import { CompanySecretList, CompanySecretPut, SecretKey } from "./secrets";

describe("company secret schemas", () => {
  it("accepts an environment-variable style key and rejects anything else", () => {
    expect(SecretKey.parse("ANTHROPIC_API_KEY")).toBe("ANTHROPIC_API_KEY");
    for (const bad of ["lowercase", "WITH-DASH", "1LEADING", "A", ""]) expect(SecretKey.safeParse(bad).success).toBe(false);
  });

  it("lists keys and timestamps, never values", () => {
    const list = CompanySecretList.parse({ items: [{ key: "OPENAI_API_KEY", createdAt: "2026-10-19T10:00:00.000Z", updatedAt: "2026-10-19T10:00:00.000Z" }] });
    expect(Object.keys(list.items[0]!)).toEqual(["key", "createdAt", "updatedAt"]);
    expect(CompanySecretPut.safeParse({ value: "" }).success).toBe(false);
  });
});
