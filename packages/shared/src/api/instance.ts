import { z } from "zod";
import { HarnessConfigField } from "./runtime";

export const DetectedHarnessKind = z.enum(["claude_local", "codex_local", "process", "http", "fake"]);
export type DetectedHarnessKind = z.infer<typeof DetectedHarnessKind>;
/**
 * `ready`: usable now; `needs_login`: installed, not signed in; `missing`: not on PATH; `unknown`: installed, but the sign-in
 * probe did not answer in time, so neither `ready` (never recommended) nor `needs_login` (no "run login" advice) is honest.
 * Harnesses with nothing to detect are `ready`.
 */
export const DetectedHarnessStatus = z.enum(["ready", "needs_login", "missing", "unknown"]);
export type DetectedHarnessStatus = z.infer<typeof DetectedHarnessStatus>;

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
    /** Always true in P2 (a registered adapter answers for every kind); P4's install flow may list kinds without one. */
    adapter: z.boolean(),
    /** How to install the binary, for the onboarding tile. */
    install: z.string().nullable(),
    /** The environment variable an API key would go in, when the harness accepts one. */
    apiKeyEnv: z.string().nullable(),
    models: z.array(z.string()),
    defaultModel: z.string().nullable(),
    fields: z.array(HarnessConfigField),
  })
  .meta({ id: "DetectedHarness" });
export type DetectedHarness = z.infer<typeof DetectedHarness>;

export const DetectedHarnessList = z.object({ items: z.array(DetectedHarness), recommended: DetectedHarnessKind.nullable() }).meta({ id: "DetectedHarnessList" });
export type DetectedHarnessList = z.infer<typeof DetectedHarnessList>;
