import { readFileSync } from "node:fs";
import { DECIDE_KINDS, decisions, newId, type Database, type DecideKind } from "@hindsightai/db";
import { z } from "zod";
import type { Config } from "../config";
import type { Logger } from "../log";
import type { HarnessDecider } from "./decide-harness";
import defaultThresholds from "./decide-thresholds.json" with { type: "json" };

/**
 * The decision D1. It is a choice of one option. Two backends can answer. The decision model
 * `hs-decide-1-flash` answers first when it is configured. Else the harness answers: the agent CLI of the instance
 * (decide-harness.ts). The thresholds file holds one threshold for each decision, for every backend. An answer with
 * a confidence at or above the threshold has the outcome `decided`. An answer below it has the outcome `asked`, and
 * so has a harness that is unsure. When no backend answers, the outcome is `unreachable`.
 */

export const DECIDE_MODEL = "hs-decide-1-flash";
/** The `backend` of a decision row: the decision model, its fake mode, or the harness kind. */
export type DecideBackend = "decide_model" | "fake" | "claude_local" | "codex_local";
export const DECIDE_TIMEOUT_MS = 5_000;

const ThresholdEntry = z.object({
  /** The lowest confidence of a decided answer, for every backend. */
  threshold: z.number().min(0).max(1),
  /** What the calibration found. Kept in the file for a person to read. The service does not read it. */
  calibration: z.record(z.string(), z.unknown()).optional(),
});
export const ThresholdsFile = z.object({
  note: z.string().optional(),
  decisions: z.record(z.enum(DECIDE_KINDS), ThresholdEntry),
});
export type Thresholds = z.infer<typeof ThresholdsFile>;

/** The thresholds file, read once at start. A path replaces the file next to this service. */
export function loadThresholds(path: string | undefined): Thresholds {
  const raw: unknown = path === undefined ? defaultThresholds : JSON.parse(readFileSync(path, "utf8"));
  return ThresholdsFile.parse(raw);
}

/** One answer of the model, as `answers.q` carries it. */
export const ModelAnswer = z.object({ type: z.literal("choice"), choice: z.string(), confidence: z.number().min(0).max(1), probabilities: z.record(z.string(), z.number()).optional() });
export type ModelAnswer = z.infer<typeof ModelAnswer>;
const ModelResponse = z.object({ answers: z.object({ q: ModelAnswer }) });

export interface DecideInput {
  companyId: string;
  decision: DecideKind;
  /** What the model reads, such as the note of the person. */
  state: string;
  /** The question and its tests. They hold for any domain. */
  instructions: string;
  /** The options of the choice. */
  options: string[];
  /** What the decision is about, such as `comment:<id>`. */
  subjectRef?: string | null;
  /** False writes no `decisions` row. The calibration uses it. */
  record?: boolean;
}

/** `decided` holds an answer at or above the threshold. `asked` holds an answer below it, or none from an unsure harness. */
export type DecideResult =
  | { outcome: "decided"; answer: string; confidence: number }
  | { outcome: "asked"; answer: string | null; confidence: number | null }
  | { outcome: "unreachable"; answer: null; confidence: null };

export interface DecideService {
  decide(input: DecideInput): Promise<DecideResult>;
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
  /** The harness backend. Absent: only the decision model answers. Fake mode never runs it, so a test starts no CLI. */
  harness?: HarnessDecider;
}

/** The hosted model. With no key, Flywheel does not call it. */
export const HOSTED_DECIDE_URL = "https://inference.hindsight.vectorize.io";

/** The request body of spec §5, for one question. */
export function requestBody(input: Pick<DecideInput, "state" | "instructions" | "options">): Record<string, unknown> {
  const q = { type: "choice", instructions: input.instructions, criteria: Object.fromEntries(input.options.map((option) => [option, null])) };
  return { model: DECIDE_MODEL, state: input.state, questions: { q } };
}

/** The answer and its confidence, or null when the answer is no option of the question. */
export function readAnswer(options: string[], answer: ModelAnswer): { answer: string; confidence: number } | null {
  return options.includes(answer.choice) ? { answer: answer.choice, confidence: answer.confidence } : null;
}

export function createDecideService(deps: DecideDeps): DecideService {
  const thresholds = deps.thresholds ?? loadThresholds(deps.config.decideThresholdsFile);
  const fake = new Map<DecideKind, ModelAnswer>();
  const doFetch = deps.fetch ?? fetch;
  const timeoutMs = deps.timeoutMs ?? DECIDE_TIMEOUT_MS;
  const { decideUrl, decideApiKey, decideMode } = deps.config;
  /** With no key, Flywheel does not call the hosted model. Another URL is a model that a person runs. */
  const modelConfigured = !(decideApiKey === undefined && decideUrl.replace(/\/+$/, "") === HOSTED_DECIDE_URL);
  const harness = decideMode === "real" ? deps.harness : undefined;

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
    async decide(input) {
      const { threshold } = thresholds.decisions[input.decision];
      let backend: DecideBackend | null = null;
      let result: DecideResult = { answer: null, confidence: null, outcome: "unreachable" };
      // The decision model answers first. The harness answers when the model gives no answer.
      const model = await ask(input);
      const read = model === null ? null : readAnswer(input.options, model);
      if (model !== null && read === null) {
        deps.log.warn("the decision model answered with no option of the question", { decision: input.decision, choice: model.choice });
      }
      if (read !== null) {
        backend = decideMode === "fake" ? "fake" : "decide_model";
        result = { answer: read.answer, confidence: read.confidence, outcome: read.confidence >= threshold ? "decided" : "asked" };
      } else if (harness) {
        const asked = await harness.ask(input);
        if (asked.answer !== null && asked.backend !== null) {
          backend = asked.backend;
          result =
            "unsure" in asked.answer
              ? { answer: null, confidence: null, outcome: "asked" }
              : { answer: asked.answer.answer, confidence: asked.answer.confidence, outcome: asked.answer.confidence >= threshold ? "decided" : "asked" };
        }
      }
      if (input.record !== false) {
        // The row lets a person read why Flywheel did a thing. A failed write must not stop the caller, so it is logged.
        await deps.db.insert(decisions).values({
          id: newId(),
          companyId: input.companyId,
          decision: input.decision,
          state: { state: input.state, instructions: input.instructions, options: input.options },
          answer: result.answer,
          confidence: result.confidence,
          probabilities: read === null ? null : (model?.probabilities ?? null),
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
