import { describe, expect, it } from "vitest";
import { exportWorkMemoryPreset, importWorkMemoryPreset } from "../src/api/work-memory-preset";
import type { WorkMemoryPolicy } from "../src/api/similar-work";

const type = { key: "incident", isDeliverable: false, deliverableMedia: null, fields: [] };
const sourceId = "11111111-1111-4111-8111-111111111111";
const destinationId = "22222222-2222-4222-8222-222222222222";
const policy: WorkMemoryPolicy = { mode: "exceptions", captureStopped: true, terminals: [
  { stageId: sourceId, outcome: "resolved", evidence: "approved_summary" },
] };
const source = [{ id: sourceId, key: "closed" }];
const destination = [{ id: destinationId, key: "closed" }];

describe("installed work memory presets", () => {
  it("moves an exception policy between custom pipelines by stable key, and requires local activation", () => {
    const preset = exportWorkMemoryPreset(type, source, policy);
    expect(JSON.stringify(preset)).not.toContain(sourceId);
    expect(preset.mode).toBe("exceptions");
    expect(importWorkMemoryPreset(preset, type, destination)).toEqual({
      ...policy, mode: "disabled", terminals: [{ stageId: destinationId, outcome: "resolved", evidence: "approved_summary" }],
    });
  });

  it("rejects missing or ambiguous mappings, mismatched types and extra source data", () => {
    const preset = exportWorkMemoryPreset(type, source, policy);
    expect(() => exportWorkMemoryPreset(type, [], policy)).toThrow();
    expect(() => importWorkMemoryPreset(preset, type, [])).toThrow();
    expect(() => importWorkMemoryPreset(preset, type, [...destination, ...source])).toThrow();
    expect(() => importWorkMemoryPreset(preset, { ...type, key: "ticket" }, destination)).toThrow();
    expect(() => importWorkMemoryPreset({ ...preset, bankId: "foreign" }, type, destination)).toThrow();
    expect(() => importWorkMemoryPreset({ ...preset, terminals: [{ ...preset.terminals[0], evidence: "other" }] }, type, destination)).toThrow();
  });

  it("requires the destination's payment-date field and a matching commissioning key", () => {
    const deal = { ...type, key: "deal", fields: [{ name: "paid-on", kind: "date" }] };
    const input: WorkMemoryPolicy = { mode: "exceptions", commitmentDecisionKey: "accept-order", terminals: [
      { stageId: sourceId, outcome: "paid", evidence: "bank_confirmation" },
    ] };
    const preset = exportWorkMemoryPreset(deal, source, input);
    expect(() => importWorkMemoryPreset(preset, deal, destination)).toThrow();
    expect(() => importWorkMemoryPreset(preset, { ...deal, fields: [] }, destination, ["accept-order"])).toThrow();
    const imported = importWorkMemoryPreset(preset, deal, destination, ["accept-order"]);
    expect(imported.commitmentDecisionKey).toBe("accept-order");
    expect(imported.terminals[0]?.stageId).toBe(destinationId);
  });
});
