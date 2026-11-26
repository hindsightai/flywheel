import { DISTILL_SCHEMA, distillQuery, HINDSIGHT_SCHEMA_TYPES, readAnswer } from "../../src/services/distill";
import { SWEEP_SCHEMA } from "../../src/services/rule-sweep";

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

/** Plan Part K, Task K2: the replay eval found rules made from notes that ask for one change to one item. */
describe("the general words of a note", () => {
  const answer = { isRule: true, rule: "Reply in the language of the customer.", repeats: ["r1"], replaces: [], stage: "", role: "", check: "" };

  it("come first in the schema, so the distiller copies them before it decides", () => {
    const schema = DISTILL_SCHEMA as { required: string[]; properties: Record<string, unknown> };
    expect(schema.required[0]).toBe("generalWords");
    expect(Object.keys(schema.properties)[0]).toBe("generalWords");
  });

  it("when empty, make the answer give no rule, whatever isRule says", () => {
    expect(readAnswer({ ...answer, generalWords: "  " })).toMatchObject({ isRule: false });
  });

  it("when given, keep the rule and the repeats", () => {
    expect(readAnswer({ ...answer, generalWords: "Always answer in the language the customer wrote in." })).toMatchObject({ isRule: true, repeats: ["r1"] });
  });

  it("when missing, keep the isRule of the answer", () => {
    expect(readAnswer(answer)).toMatchObject({ isRule: true });
  });

  it("are asked for in the query, which says when a note gives no rule", () => {
    const query = distillQuery({ speaker: "Boss", subject: "a task", note: "A note.", excerpt: null, stages: [], roles: [], active: [] });
    expect(query).toContain("generalWords");
    expect(query).toContain("A note gives no rule when");
  });
});
