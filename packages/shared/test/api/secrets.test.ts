import { CompanySecretBinding, CompanySecretBindingCreate, CompanySecretDetail, CompanySecretList, CompanySecretProposalCreate, CompanySecretPut, CompanySecretVersion, SecretKey, UserSecretDefinitionCreate } from "../../src/api/secrets";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const at = "2026-10-20T00:00:00.000Z";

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

describe("the vault's new shapes", () => {
  it("a version shows a short fingerprint and never a value", () => {
    const v = CompanySecretVersion.parse({ version: 2, status: "current", fingerprint: "1f3a9c02", createdAt: at, revokedAt: null });
    expect(v.fingerprint).toHaveLength(8);
    expect(CompanySecretVersion.safeParse({ ...v, value: "sk-x" }).success).toBe(true); // unknown keys are stripped, never echoed
    expect(CompanySecretVersion.parse({ ...v, value: "sk-x" })).not.toHaveProperty("value");
    expect(Object.keys(CompanySecretDetail.shape)).not.toContain("value");
  });

  it("a binding points a target at a key and a version selector", () => {
    const b = CompanySecretBindingCreate.parse({ key: "NOTION_TOKEN", targetType: "tool_connection", targetId: ID, configPath: "headers.Authorization" });
    expect(b.versionSelector).toBe("latest");
    expect(b.required).toBe(true);
    expect(b.scope).toBe("company");
    expect(CompanySecretBindingCreate.safeParse({ key: "NOTION_TOKEN", targetType: "workspace", targetId: ID, configPath: "x" }).success).toBe(false);
    expect(CompanySecretBinding.parse({ id: ID, companyId: ID, ...b, createdAt: at, updatedAt: at }).key).toBe("NOTION_TOKEN");
  });

  it("a proposal is a secret the company lacks, or a binding for one it has, and always carries a justification", () => {
    expect(CompanySecretProposalCreate.safeParse({ kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "The design task needs it." }).success).toBe(true);
    expect(CompanySecretProposalCreate.safeParse({ kind: "secret", key: "FIGMA_TOKEN", name: "Figma token" }).success).toBe(false);
    expect(CompanySecretProposalCreate.safeParse({ kind: "binding", key: "NOTION_TOKEN", justification: "I need it for the research task.", targetConnectionId: ID }).success).toBe(true);
    expect(CompanySecretProposalCreate.safeParse({ kind: "binding", key: "NOTION_TOKEN", justification: "x" }).success).toBe(false);
    // A proposal never carries a value: the operator types it into the inbox form.
    expect(CompanySecretProposalCreate.parse({ kind: "secret", key: "FIGMA_TOKEN", name: "Figma token", justification: "x", value: "sk-leak" })).not.toHaveProperty("value");
  });

  it("a user secret definition declares what each member must supply", () => {
    expect(UserSecretDefinitionCreate.parse({ key: "FIGMA_TOKEN", name: "Figma token" }).usageGuidance).toBe("");
  });
});
