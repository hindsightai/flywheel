import { AGENT_ROLE_CHARTERS, AGENT_ROLE_NAMES, AGENT_ROLE_TITLES, AGENT_ROLES, AgentRole, pickDefaultManager } from "./roles";

describe("agent roles", () => {
  it("lists the twelve presets, each with a name, a title, and a charter headed by the title", () => {
    expect(AGENT_ROLES).toEqual(["ceo", "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general"]);
    expect(AgentRole.parse("pm")).toBe("pm");
    expect(AgentRole.safeParse("intern").success).toBe(false);
    for (const role of AGENT_ROLES) {
      expect(AGENT_ROLE_NAMES[role].length, role).toBeGreaterThan(0);
      expect(AGENT_ROLE_TITLES[role].length, role).toBeGreaterThan(0);
      expect(AGENT_ROLE_CHARTERS[role], role).toContain(`# ${AGENT_ROLE_TITLES[role]}`);
      expect(AGENT_ROLE_CHARTERS[role], role).toContain("## How you work");
    }
    expect(AGENT_ROLE_NAMES.ceo).toBe("CEO");
    expect(AGENT_ROLE_TITLES.ceo).toBe("Chief Executive Officer");
  });

  it("defaults the manager to the earliest non-retired CEO, to nobody for a CEO hire, and to nobody without one", () => {
    const agents = [
      { id: "019a-0002", role: "ceo", status: "retired" },
      { id: "019a-0003", role: "ceo", status: "active" },
      { id: "019a-0001", role: "engineer", status: "active" },
      { id: "019a-0004", role: "ceo", status: "paused" },
    ] as const;
    expect(pickDefaultManager("engineer", agents)).toBe("019a-0003");
    expect(pickDefaultManager("ceo", agents)).toBeNull();
    expect(pickDefaultManager("engineer", [agents[2]])).toBeNull();
    expect(pickDefaultManager("engineer", [])).toBeNull();
  });
});
