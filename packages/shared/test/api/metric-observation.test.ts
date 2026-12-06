import { describe, expect, it } from "vitest";
import { FactRecord, MeasureDefine } from "../../src/api/facts";

const input = { measureId: "01911111-1111-7111-8111-111111111111", readAt: "2026-12-04T00:00:00.000Z", value: 0 };
describe("metric observation contracts", () => {
  it("keeps revision identity and source reporting date on an observed zero", () => {
    const observation = { ...input, effectiveDate: "2026-12-03", sourceSubjectId: "masked-channel", observationKey: "masked-channel:2026-12-03", revision: 2 };
    expect(FactRecord.parse(observation)).toMatchObject(observation);
    expect(FactRecord.parse(input)).toMatchObject(input);
  });
  it("preserves a custom lead's explicit question and definition", () => {
    const meaning = { question: "How many orders shipped?", subject: "function", reading: "period_total" };
    expect(MeasureDefine.parse({ name: "Orders", key: "orders", from: "Warehouse", source: "agent", meaning })).toMatchObject({ meaning });
  });
});
