import { DEFAULT_HIRE_HEARTBEAT, AGENT_ROLE_CHARTERS, AGENT_ROLE_NAMES, AGENT_ROLE_TITLES, AGENT_ROLES, AgentRole, pickDefaultManager } from "../../src/domain/roles";

describe("agent roles", () => {
  it("lists the 12 presets, each with a name, a title, and a charter headed by the title", () => {
    expect(AGENT_ROLES).toEqual(["ceo", "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general"]);
    expect(AgentRole.parse("pm")).toBe("pm");
    expect(AgentRole.safeParse("intern").success).toBe(false);
    for (const role of AGENT_ROLES) {
      expect(AGENT_ROLE_NAMES[role].length, role).toBeGreaterThan(0);
      expect(AGENT_ROLE_TITLES[role].length, role).toBeGreaterThan(0);
      expect(AGENT_ROLE_CHARTERS[role], role).toContain(`# ${AGENT_ROLE_TITLES[role]}`);
      expect(AGENT_ROLE_CHARTERS[role], role).toMatch(/## What you own\n\n(- .+\n)+$/);
    }
    expect(AGENT_ROLE_NAMES.ceo).toBe("CEO");
    expect(AGENT_ROLE_TITLES.ceo).toBe("Chief Executive Officer");
  });

  /** UX fixes, Task 10: timer runs with no task held the agent's slot for 18 to 22 minutes in each organization. */
  it("gives a hire no timer: it runs when work wakes it", () => {
    expect(DEFAULT_HIRE_HEARTBEAT).toEqual({ enabled: false, intervalSec: 0, skipTimerWhenNoActionableWork: true });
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

/**
 * A company with a Chief of Staff has no CEO, so every researcher she hired reported to nobody: their finished
 * work went past her to the Boss's inbox, and the Boss got the review queue of a team he had never met.
 */
describe("pickDefaultManager", () => {
  const chief = { id: "c", role: "pm" as const, status: "active" };
  const ceo = { id: "a", role: "ceo" as const, status: "active" };

  it("reports to whoever asked for the hire, before any CEO", () => {
    expect(pickDefaultManager("researcher", [chief, ceo], chief.id)).toBe(chief.id);
  });

  it("falls back to the CEO when a person hired, and to nobody when there is neither", () => {
    expect(pickDefaultManager("researcher", [chief, ceo], null)).toBe(ceo.id);
    expect(pickDefaultManager("researcher", [chief], null)).toBeNull();
  });

  it("ignores a hirer who is gone, and a CEO never reports to anyone", () => {
    expect(pickDefaultManager("researcher", [{ ...chief, status: "retired" }, ceo], chief.id)).toBe(ceo.id);
    expect(pickDefaultManager("ceo", [chief], chief.id)).toBeNull();
  });
});
