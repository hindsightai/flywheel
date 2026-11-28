import { readFileSync } from "node:fs";
import { decisions, newId, type Database, type DecideKind, type DecideOutcome } from "@hindsight-os/db";
import { z } from "zod";
import type { Config } from "../config";
import type { Logger } from "../log";
import type { HarnessDecider } from "./decide-harness";
import defaultThresholds from "./decide-thresholds.json" with { type: "json" };

/**
 * Spec §5: the decisions D1, D3 and D4. Two backends can answer. The decision model `hs-decide-1-flash` answers first when
 * it is configured and a calibration opened the decision. Else the harness answers: the agent CLI of the instance
 * (decide-harness.ts). Each backend has its own threshold. Below it, the outcome is `asked`, and the caller asks the
 * person. When no backend answers, the outcome is `unreachable`, and the caller does what it did before the model.
 */

export const DECIDE_MODEL = "hs-decide-1-flash";
/** The threshold of a decision with no calibration. No confidence reaches it, so every answer is `asked`. */
export const CLOSED_THRESHOLD = 1.01;
/** The threshold of a harness answer with no calibration. It is open: each answer that is not unsure is decided. */
export const HARNESS_OPEN_THRESHOLD = 0;
/** The `backend` of a decision row: the decision model, its fake mode, or the harness kind. */
export type DecideBackend = "decide_model" | "fake" | "claude_local" | "codex_local";
export const DECIDE_TIMEOUT_MS = 5_000;

/** The decisions that a caller asks. The column `decisions.decision` admits `d2` and `d5` too, because an old row can hold them. */
const ASKED = ["d1", "d3", "d4"] as const satisfies readonly DecideKind[];
export type AskedDecision = (typeof ASKED)[number];

/** Spec §5: D3 is a yes or no question. The others are a choice of one option. */
export const isYesNo = (decision: AskedDecision): boolean => decision === "d3";

const ThresholdEntry = z.object({
  threshold: z.number().min(0).max(CLOSED_THRESHOLD).optional(),
  /** The answer that the `noul` probability points to. The model card does not say. Task A3 finds it. */
  noulMeans: z.enum(["yes", "no"]).optional(),
  /** What the calibration found. Kept in the file for a person to read. The service does not read it. */
  calibration: z.record(z.string(), z.unknown()).optional(),
  /** The threshold of a harness answer. With none, it is open. A calibration of the harness can set it. */
  harness: z.object({ threshold: z.number().min(0).max(CLOSED_THRESHOLD) }).optional(),
});
export const ThresholdsFile = z.object({
  note: z.string().optional(),
  decisions: z.partialRecord(z.enum(ASKED), ThresholdEntry),
});
export type Thresholds = z.infer<typeof ThresholdsFile>;

/** The thresholds file, read once at start. A path replaces the file next to this service. */
export function loadThresholds(path: string | undefined): Thresholds {
  const raw: unknown = path === undefined ? defaultThresholds : JSON.parse(readFileSync(path, "utf8"));
  return ThresholdsFile.parse(raw);
}

/** One answer of the model, as `answers.q` carries it. */
const ChoiceAnswer = z.object({ type: z.literal("choice"), choice: z.string(), confidence: z.number().min(0).max(1), probabilities: z.record(z.string(), z.number()).optional() });
const NoulAnswer = z.object({ type: z.literal("noul"), noul: z.number().min(0).max(1) });
export const ModelAnswer = z.discriminatedUnion("type", [ChoiceAnswer, NoulAnswer]);
export type ModelAnswer = z.infer<typeof ModelAnswer>;
const ModelResponse = z.object({ answers: z.object({ q: ModelAnswer }) });

export interface DecideInput {
  companyId: string;
  decision: AskedDecision;
  /** What the model reads: the comment, the work product, the lesson. */
  state: string;
  /** The question and its tests. They hold for any domain. */
  instructions: string;
  /** The options of a choice. A yes or no decision gives `["yes", "no"]`. */
  options: string[];
  /** What the decision is about, such as `comment:<id>`. */
  subjectRef?: string | null;
  /** False writes no `decisions` row. The calibration uses it. */
  record?: boolean;
}

export interface DecideResult {
  /** The model's answer, also when it is `asked`. Null when the model was unreachable. */
  answer: string | null;
  confidence: number | null;
  outcome: DecideOutcome;
}

export interface DecideService {
  decide(input: DecideInput): Promise<DecideResult>;
  /**
   * True when a backend can decide the decision: a calibration opened it for the decision model, or a harness can
   * answer. False: the caller does not ask, and does what it did before the model. In fake mode, only the calibration
   * counts, as no harness runs in a test.
   */
  canDecide(decision: AskedDecision): boolean;
  /** The fake mode answers from this map, by decision. A decision with no answer here is `unreachable`. */
  fake: Map<AskedDecision, ModelAnswer>;
}

export interface DecideDeps {
  db: Database;
  log: Logger;
  config: Pick<Config, "decideUrl" | "decideApiKey" | "decideMode" | "decideThresholdsFile">;
  /** A test gives its own thresholds. Else the file is read once, here. */
  thresholds?: Thresholds;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** The harness backend. Absent: only the decision model answers. app.ts gives it in real mode. */
  harness?: HarnessDecider;
}

/** The hosted model. With no key, HOS does not call it. */
export const HOSTED_DECIDE_URL = "https://inference.hindsight.vectorize.io";

/** The request body of spec §5, for one question. */
export function requestBody(input: Pick<DecideInput, "decision" | "state" | "instructions" | "options">): Record<string, unknown> {
  const q = isYesNo(input.decision)
    ? { type: "noul", instructions: input.instructions }
    : { type: "choice", instructions: input.instructions, criteria: Object.fromEntries(input.options.map((option) => [option, null])) };
  return { model: DECIDE_MODEL, state: input.state, questions: { q } };
}

/** The answer and its confidence, or null when the answer does not fit the question. */
export function readAnswer(decision: AskedDecision, options: string[], answer: ModelAnswer, noulMeans: "yes" | "no"): { answer: string; confidence: number } | null {
  if (isYesNo(decision)) {
    if (answer.type !== "noul") return null;
    const yes = noulMeans === "yes" ? answer.noul : 1 - answer.noul;
    return { answer: yes >= 0.5 ? "yes" : "no", confidence: Math.max(answer.noul, 1 - answer.noul) };
  }
  if (answer.type !== "choice" || !options.includes(answer.choice)) return null;
  return { answer: answer.choice, confidence: answer.confidence };
}

export function createDecideService(deps: DecideDeps): DecideService {
  const thresholds = deps.thresholds ?? loadThresholds(deps.config.decideThresholdsFile);
  const fake = new Map<AskedDecision, ModelAnswer>();
  const doFetch = deps.fetch ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DECIDE_TIMEOUT_MS;
  const { decideUrl, decideApiKey, decideMode } = deps.config;
  /** With no key, HOS does not call the hosted model. Another URL is a model that a person runs. */
  const modelConfigured = !(decideApiKey === undefined && decideUrl.replace(/\/+$/, "") === HOSTED_DECIDE_URL);
  const harness = decideMode === "real" ? deps.harness : undefined;
  const calibrated = (decision: AskedDecision) => (thresholds.decisions[decision]?.threshold ?? CLOSED_THRESHOLD) < CLOSED_THRESHOLD;

  /** The model's answer, or null when it cannot be reached or answers out of shape. */
  async function ask(input: DecideInput): Promise<ModelAnswer | null> {
    if (decideMode === "fake") return fake.get(input.decision) ?? null;
    if (!modelConfigured) return null;
    try {
      const response = await doFetch(`${decideUrl}/v1/systemone`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(decideApiKey === undefined ? {} : { authorization: `Bearer ${decideApiKey}` }) },
        body: JSON.stringify(requestBody(input)),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        deps.log.warn("the decision model refused a call", { decision: input.decision, status: response.status });
        return null;
      }
      const parsed = ModelResponse.safeParse(await response.json());
      if (!parsed.success) {
        deps.log.warn("the decision model answered out of shape", { decision: input.decision });
        return null;
      }
      return parsed.data.answers.q;
    } catch (err) {
      deps.log.warn("the decision model did not answer", { decision: input.decision, error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  }

  return {
    fake,
    canDecide: (decision) => calibrated(decision) || harness !== undefined,
    async decide(input) {
      const entry = thresholds.decisions[input.decision];
      let threshold = entry?.threshold ?? CLOSED_THRESHOLD;
      let backend: DecideBackend | null = null;
      let result: DecideResult = { answer: null, confidence: null, outcome: "unreachable" };
      // The decision model answers first. With a harness, an uncalibrated model is not asked: each of its answers
      // would be `asked`, and the person would get each decision.
      const useModel = decideMode === "fake" || (modelConfigured && (calibrated(input.decision) || harness === undefined));
      const model = useModel ? await ask(input) : null;
      const read = model === null ? null : readAnswer(input.decision, input.options, model, entry?.noulMeans ?? "yes");
      if (model !== null && read === null) {
        deps.log.warn("the decision model answered with no option of the question", { decision: input.decision, choice: model.type === "choice" ? model.choice : `noul:${model.noul}` });
      }
      if (read !== null) {
        backend = decideMode === "fake" ? "fake" : "decide_model";
        result = { answer: read.answer, confidence: read.confidence, outcome: read.confidence >= threshold ? "decided" : "asked" };
      } else if (harness) {
        const asked = await harness.ask(input);
        if (asked.answer !== null && asked.backend !== null) {
          backend = asked.backend;
          threshold = entry?.harness?.threshold ?? HARNESS_OPEN_THRESHOLD;
          result =
            "unsure" in asked.answer
              ? { answer: null, confidence: null, outcome: "asked" }
              : { answer: asked.answer.answer, confidence: asked.answer.confidence, outcome: asked.answer.confidence >= threshold ? "decided" : "asked" };
        }
      }
      if (input.record !== false) {
        // The row lets a person read why HOS did a thing. A failed write must not stop the caller, so it is logged.
        await deps.db.insert(decisions).values({
          id: newId(),
          companyId: input.companyId,
          decision: input.decision,
          state: { state: input.state, instructions: input.instructions, options: input.options },
          answer: result.answer,
          confidence: result.confidence,
          probabilities: read === null ? null : model?.type === "choice" ? (model.probabilities ?? null) : model?.type === "noul" ? { noul: model.noul } : null,
          threshold,
          outcome: result.outcome,
          backend,
          subjectRef: input.subjectRef ?? null,
        }).catch((err: unknown) => {
          deps.log.error("a decision row was not written", { decision: input.decision, subjectRef: input.subjectRef ?? null, error: err instanceof Error ? err.message : String(err) });
        });
      }
      return result;
    },
  };
}
