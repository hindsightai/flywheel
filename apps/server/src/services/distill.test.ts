import { DISTILL_SCHEMA, HINDSIGHT_SCHEMA_TYPES, readAnswer } from "./distill";
import { SWEEP_SCHEMA } from "./rule-sweep";

/** Plan Part K, Task K2: the replay eval found that Hindsight refused the distill schema with HTTP 500. */
describe("the response schemas", () => {
  it.each([
    ["distill", DISTILL_SCHEMA],
    ["sweep", SWEEP_SCHEMA],
  ])("of the %s give each property one type that Hindsight accepts", (_name, schema) => {
    const properties = (schema as { properties: Record<string, { type?: unknown }> }).properties;
    for (const property of Object.values(properties)) expect(HINDSIGHT_SCHEMA_TYPES.has(property.type as string)).toBe(true);
  });

  it("an empty stage, role and check read as null", () => {
    expect(readAnswer({ isRule: true, rule: "Reply in the language of the customer.", repeats: [], replaces: [], stage: "", role: " ", check: "" })).toMatchObject({ stage: null, role: null, check: null });
  });
});
