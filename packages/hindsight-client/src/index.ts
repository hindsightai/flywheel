export { HindsightError } from "./errors";
export { health } from "./health";
export type { HealthResult, HealthOptions } from "./health";
export type { HindsightBanks, HindsightDocumentProof, EnsureBankInput, RetainDocumentInput, RecallDocumentsInput, RemoveDocumentInput, ReflectInput, ReflectResult } from "./banks";
export { createFakeHindsight } from "./fake";
export type { FakeHindsight, FakeBank, FakeCall } from "./fake";
export { createRealHindsight, DEFAULT_TIMEOUT_MS } from "./real";
export type { RealHindsightOptions } from "./real";
// Re-exported for compatibility: describeError now lives in @hindsight-os/shared.
export { describeError } from "@hindsight-os/shared";
