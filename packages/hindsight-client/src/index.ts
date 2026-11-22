export { HindsightError } from "./errors";
export { health } from "./health";
export type { HealthResult, HealthOptions } from "./health";
export type { HindsightBanks, EnsureBankInput, BankStats, BankConfig, BankConfigUpdate, MemoryDefense, ObservationStrategy, RetainItem, RecallQuery, RecallHit, TagGroup, ReflectInput, ReflectResult, Directive, BankTemplate, BankTemplateResult, MentalModel, MentalModelInput, MentalModelVersion, EntityLabelGroup, PageTrigger, PageInput, PageUpdate, KnowledgePage, PageHit } from "./banks";
export { createFakeHindsight } from "./fake";
export type { FakeHindsight, FakeBank, FakeCall, FakeCallInput, FakeMentalModel, FakePage } from "./fake";
export { createRealHindsight, DEFAULT_TIMEOUT_MS, DEFAULT_RETAIN_TIMEOUT_MS, DEFAULT_REFLECT_TIMEOUT_MS } from "./real";
export type { RealHindsightOptions } from "./real";
// Re-exported for compatibility: describeError now lives in @hindsight-os/shared.
export { describeError } from "@hindsight-os/shared";
