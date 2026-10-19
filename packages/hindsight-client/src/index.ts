export { HindsightError } from "./errors";
export { health } from "./health";
export type { HealthResult, HealthOptions } from "./health";
export type { HindsightBanks, EnsureBankInput, BankStats, BankConfig } from "./banks";
export { createFakeHindsight } from "./fake";
export type { FakeHindsight, FakeBank, FakeCall } from "./fake";
// Re-exported for compatibility: describeError now lives in @hindsight-os/shared.
export { describeError } from "@hindsight-os/shared";
