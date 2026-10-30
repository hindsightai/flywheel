import { z } from "zod";
import { HarnessConfigField } from "./runtime";

/**
 * Every harness the instance can report on. The first five are coding agents on the user's machine; `opencode_local`,
 * `gemini_local` and `cursor` are detected (for `doctor` and this endpoint) but have no adapter yet, so nothing can be
 * run on them and they never get an onboarding tile (`adapter: false`).
 */
export const DetectedHarnessKind = z.enum(["claude_local", "codex_local", "opencode_local", "gemini_local", "cursor", "process", "http", "fake"]);
export type DetectedHarnessKind = z.infer<typeof DetectedHarnessKind>;
/**
 * `ready`: usable now; `needs_login`: installed, not signed in; `missing`: not on PATH; `unknown`: installed, but the sign-in
 * probe did not answer in time, so neither `ready` (never recommended) nor `needs_login` (no "run login" advice) is honest.
 * Harnesses with nothing to detect are `ready`.
 */
export const DetectedHarnessStatus = z.enum(["ready", "needs_login", "missing", "unknown"]);
export type DetectedHarnessStatus = z.infer<typeof DetectedHarnessStatus>;
/**
 * What `detail` is about. Detection runs on the machine and knows nothing about where its answer will be read — the
 * onboarding wizard has no agent yet, an agent's page has one and a Test setup button — so the sentence states the
 * fact and this code lets each reader add the next step that is true for it.
 */
export const DetectedHarnessDetailCode = z.enum(["probe_timeout"]);
export type DetectedHarnessDetailCode = z.infer<typeof DetectedHarnessDetailCode>;

/**
 * One model a harness can run, with the sentence that tells somebody which to pick.
 *
 * A bare list of names is a list of guesses. The detail is the adapter's own words about the model, so the
 * screen never has to invent a reason.
 */
export const HarnessModel = z.object({ id: z.string().min(1).max(80), detail: z.string().max(200).default("") }).meta({ id: "HarnessModel" });
export type HarnessModel = z.infer<typeof HarnessModel>;

export const DetectedHarness = z
  .object({
    kind: DetectedHarnessKind,
    label: z.string(),
    /** The binary probed, when there is one. */
    binary: z.string().nullable(),
    status: DetectedHarnessStatus,
    path: z.string().nullable(),
    version: z.string().nullable(),
    /** The signed-in account as the CLI reports it, when it does. */
    account: z.string().nullable(),
    /** One sentence when the status needs one (why `unknown`, what the login probe said). */
    detail: z.string().nullable().optional(),
    /** What that sentence is about, when it is one a reader should follow with a next step of its own. */
    detailCode: DetectedHarnessDetailCode.nullable().optional(),
    /** Always true in P2 (a registered adapter answers for every kind); P4's install flow may list kinds without one. */
    adapter: z.boolean(),
    /** How to install the binary, for the onboarding tile. */
    install: z.string().nullable(),
    /** The environment variable an API key would go in, when the harness accepts one. */
    apiKeyEnv: z.string().nullable(),
    models: z.array(HarnessModel),
    /** The one this harness recommends. Named by the adapter, never "whichever sorted first". */
    defaultModel: z.string().nullable(),
    fields: z.array(HarnessConfigField),
  })
  .meta({ id: "DetectedHarness" });
export type DetectedHarness = z.infer<typeof DetectedHarness>;

export const DetectedHarnessList = z.object({ items: z.array(DetectedHarness), recommended: DetectedHarnessKind.nullable() }).meta({ id: "DetectedHarnessList" });
export type DetectedHarnessList = z.infer<typeof DetectedHarnessList>;

// ---- The Claude Code sign-in session (`claude setup-token` on a pseudo-terminal) ----

export const ClaudeLoginStart = z.object({ companyId: z.uuid() }).meta({ id: "ClaudeLoginStart" });
export type ClaudeLoginStart = z.infer<typeof ClaudeLoginStart>;

export const ClaudeLoginStatus = z.enum(["starting", "waiting_for_code", "completing", "completed", "failed", "cancelled"]);
export type ClaudeLoginStatus = z.infer<typeof ClaudeLoginStatus>;

export const ClaudeLoginSession = z
  .object({
    id: z.uuid(),
    status: ClaudeLoginStatus,
    /** The sign-in URL once the CLI printed it; null before and after. */
    url: z.string().nullable(),
    /** One sentence for the card when the sign-in failed; never carries the sign-in URL or any token. */
    error: z.string().nullable(),
  })
  .meta({ id: "ClaudeLoginSession" });
export type ClaudeLoginSession = z.infer<typeof ClaudeLoginSession>;

export const ClaudeLoginCode = z.object({ code: z.string().trim().min(8).max(512) }).meta({ id: "ClaudeLoginCode" });
export type ClaudeLoginCode = z.infer<typeof ClaudeLoginCode>;
