import { readFileSync } from "node:fs";
import { decisions, newId, type Database, type DecideKind, type DecideOutcome } from "@hindsight-os/db";
import { z } from "zod";
import type { Config } from "../config";
import type { Logger } from "../log";
import defaultThresholds from "./decide-thresholds.json" with { type: "json" };

/**
 * Spec §5: the client of the decision model `hs-decide-1-flash`. It decides a choice and gives a confidence. Below the
 * threshold of the decision, the outcome is `asked`, and the caller asks the person. When the model cannot be reached,
 * the outcome is `unreachable`, and the caller does what it did before the model.
 */

export const DECIDE_MODEL = "hs-decide-1-flash";
/** The threshold of a decision with no calibration. No confidence reaches it, so every answer is `asked`. */
export const CLOSED_THRESHOLD = 1.01;
export const DECIDE_TIMEOUT_MS = 5_000;

/** Spec §5: D3 and D5 are yes or no questions. The others are a choice of one option. */
const YES_NO: ReadonlySet<DecideKind> = new Set<DecideKind>(["d3", "d5"]);
export const isYesNo = (decision: DecideKind): boolean => YES_NO.has(decision);

const ThresholdEntry = z.object({
  threshold: z.number().min(0).max(CLOSED_THRESHOLD).optional(),
  /** The answer that the `noul` probability points to. The model card does not say. Task A3 finds it. */
  noulMeans: z.enum(["yes", "no"]).optional(),
  /** What the calibration found. Kept in the file for a person to read. The service does not read it. */
  calibration: z.record(z.string(), z.unknown()).optional(),
});
export const ThresholdsFile = z.object({
  note: z.string().optional(),
  decisions: z.partialRecord(z.enum(["d1", "d2", "d3", "d4", "d5"]), ThresholdEntry),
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
  decision: DecideKind;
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
  /** True when a calibration set the decision's threshold. A decision with the closed threshold is never decided. */
  isCalibrated(decision: DecideKind): boolean;
  /** The fake mode answers from this map, by decision. A decision with no answer here is `unreachable`. */
  fake: Map<DecideKind, ModelAnswer>;
}

export interface DecideDeps {
  db: Database;
  log: Logger;
  config: Pick<Config, "decideUrl" | "decideApiKey" | "decideMode" | "decideThresholdsFile">;
  /** A test gives its own thresholds. Else the file is read once, here. */
  thresholds?: Thresholds;
  fetch?: typeof fetch;
  timeoutMs?: number;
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
export function readAnswer(decision: DecideKind, options: string[], answer: ModelAnswer, noulMeans: "yes" | "no"): { answer: string; confidence: number } | null {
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
  const fake = new Map<DecideKind, ModelAnswer>();
  const doFetch = deps.fetch ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DECIDE_TIMEOUT_MS;
  const { decideUrl, decideApiKey, decideMode } = deps.config;

  /** The model's answer, or null when it cannot be reached or answers out of shape. */
  async function ask(input: DecideInput): Promise<ModelAnswer | null> {
    if (decideMode === "fake") return fake.get(input.decision) ?? null;
    if (decideApiKey === undefined && decideUrl.replace(/\/+$/, "") === HOSTED_DECIDE_URL) return null;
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
    isCalibrated: (decision) => (thresholds.decisions[decision]?.threshold ?? CLOSED_THRESHOLD) < CLOSED_THRESHOLD,
    async decide(input) {
      const entry = thresholds.decisions[input.decision];
      const threshold = entry?.threshold ?? CLOSED_THRESHOLD;
      const model = await ask(input);
      const read = model === null ? null : readAnswer(input.decision, input.options, model, entry?.noulMeans ?? "yes");
      if (model !== null && read === null) {
        deps.log.warn("the decision model answered with no option of the question", { decision: input.decision, choice: model.type === "choice" ? model.choice : `noul:${model.noul}` });
      }
      const result: DecideResult =
        read === null ? { answer: null, confidence: null, outcome: "unreachable" } : { answer: read.answer, confidence: read.confidence, outcome: read.confidence >= threshold ? "decided" : "asked" };
      if (input.record !== false) {
        // The row lets a person read why HOS did a thing. A failed write must not stop the caller, so it is logged.
        await deps.db.insert(decisions).values({
          id: newId(),
          companyId: input.companyId,
          decision: input.decision,
          state: { state: input.state, instructions: input.instructions, options: input.options },
          answer: result.answer,
          confidence: result.confidence,
          probabilities: model?.type === "choice" ? (model.probabilities ?? null) : model?.type === "noul" ? { noul: model.noul } : null,
          threshold,
          outcome: result.outcome,
          subjectRef: input.subjectRef ?? null,
        }).catch((err: unknown) => {
          deps.log.error("a decision row was not written", { decision: input.decision, subjectRef: input.subjectRef ?? null, error: err instanceof Error ? err.message : String(err) });
        });
      }
      return result;
    },
  };
}
