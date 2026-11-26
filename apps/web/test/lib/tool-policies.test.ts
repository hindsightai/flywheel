import { ids } from "@test/fixtures";
import { describePolicy, isLimit } from "../../src/lib/tool-policies";

describe("describePolicy", () => {
  it("picks the most specific selector field: tool, then connection, then agent, then risk, then anything", () => {
    const block = (selector: Record<string, unknown>) => describePolicy({ policyType: "block", selector, config: {} }).key;
    expect(block({ toolName: "create_page", connectionId: ids.connection, agentId: ids.writer, riskLevel: "write" })).toBe("rule.block.tool");
    expect(block({ connectionId: ids.connection, agentId: ids.writer, riskLevel: "write" })).toBe("rule.block.connection");
    expect(block({ agentId: ids.writer, riskLevel: "write" })).toBe("rule.block.agentRisk");
    expect(block({ agentId: ids.writer })).toBe("rule.block.agent");
    expect(block({ riskLevel: "destructive" })).toBe("rule.block.risk");
    expect(block({})).toBe("rule.block.any");
    // The risk word is returned as the level, not as English: the component reads `tools.riskVerb.*` so the
    // sentence stays translatable instead of having a verb baked into a pure function.
    expect(describePolicy({ policyType: "require_approval", selector: { riskLevel: "write" }, config: {} })).toEqual({ key: "rule.require_approval.risk", params: { risk: "write" } });
  });

  it("a rate limit of one picks the singular key, names the app when it is scoped to one, and a remembered permission is one sentence", () => {
    expect(describePolicy({ policyType: "rate_limit", selector: {}, config: { limit: 5, windowKind: "minute", scope: "agent" } })).toEqual({ key: "rule.rate_limit.any", params: { limit: 5, window: "minute" } });
    // No ICU plural: "1 call" is its own key, and the singular key does not repeat the limit.
    expect(describePolicy({ policyType: "rate_limit", selector: {}, config: { limit: 1, windowKind: "day", scope: "agent" } })).toEqual({ key: "rule.rate_limit.anyOne", params: { window: "day" } });
    expect(describePolicy({ policyType: "rate_limit", selector: { connectionId: ids.connection }, config: { limit: 1, windowKind: "hour", scope: "connection" } }, { connections: { [ids.connection]: "Notion (team)" } })).toEqual({
      key: "rule.rate_limit.connectionOne",
      params: { window: "hour", connection: "Notion (team)" },
    });
    // A remembered permission reads as what it is, whatever it matches: the selector is machinery, not copy.
    expect(describePolicy({ policyType: "trust_rule", selector: { toolName: "create_page", agentId: ids.writer }, config: {} })).toEqual({ key: "rule.trust_rule", params: {} });
  });
});

describe("isLimit (Task C3)", () => {
  const limit = (policyType: "allow" | "block" | "require_approval" | "rate_limit" | "trust_rule", selector: Record<string, unknown>) => isLimit({ policyType, selector, config: {} });

  it("a rate limit, a block, and a policy that names an agent or an effect are limits", () => {
    expect(limit("rate_limit", { connectionId: ids.connection })).toBe(true);
    expect(limit("block", { riskLevel: "destructive" })).toBe(true);
    expect(limit("block", {})).toBe(true);
    expect(limit("allow", { agentId: ids.writer, connectionId: ids.connection })).toBe(true);
    expect(limit("require_approval", { riskLevel: "write" })).toBe(true);
  });

  it("a policy of one tool or one connection, and a trust rule, are permissions now", () => {
    expect(limit("allow", { connectionId: ids.connection })).toBe(false);
    expect(limit("block", { connectionId: ids.connection, toolName: "create_page" })).toBe(false);
    expect(limit("require_approval", { catalogEntryId: ids.catalogEntry })).toBe(false);
    expect(limit("trust_rule", { agentId: ids.writer, toolName: "create_page" })).toBe(false);
  });
});
