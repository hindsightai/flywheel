export { HindsightError } from "./errors";
export { health } from "./health";
export type { HealthResult, HealthOptions } from "./health";
export type { HindsightBanks, EnsureBankInput, ReflectInput, ReflectResult, Directive, BankTemplate } from "./banks";
export { createFakeHindsight } from "./fake";
export type { FakeHindsight, FakeBank, FakeCall, FakeCallInput } from "./fake";
export { createRealHindsight, DEFAULT_TIMEOUT_MS, DEFAULT_REFLECT_TIMEOUT_MS } from "./real";
export type { RealHindsightOptions } from "./real";
// Re-exported for compatibility: describeError now lives in @hindsight-os/shared.
export { describeError } from "@hindsight-os/shared";
