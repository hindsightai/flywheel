import { AGENT_ROLE_CAPABILITIES, AGENT_ROLE_CHARTERS, AGENT_ROLE_HEARTBEATS, AGENT_ROLE_NAMES, AGENT_ROLE_TITLES, AGENT_ROLES, AgentRole, HOW_YOU_WORK, harnessConfigForRole, pickDefaultManager } from "./roles";

describe("agent roles", () => {
  it("lists the fourteen presets, each with a name, a title, and a charter headed by the title", () => {
    expect(AGENT_ROLES).toEqual(["ceo", "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general", "supervisor", "chief_of_staff"]);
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

  it("has a chief of staff who is called Chief and looks hourly, only when there is work, under daily caps", () => {
    expect(AGENT_ROLES).toContain("chief_of_staff");
    expect(AGENT_ROLE_NAMES.chief_of_staff).toBe("Chief");
    expect(AGENT_ROLE_TITLES.chief_of_staff).toBe("Chief of Staff");
    // A quiet Boss is not a reason to run: the first real Chief spent $72 in seven hours on the supervisor's heartbeat.
    expect(AGENT_ROLE_HEARTBEATS.chief_of_staff).toEqual({ intervalSec: 300, skipTimerWhenNoActionableWork: true });
    // The supervisor keeps its own: it looks every quarter-hour whether or not there is work, and that is its job.
    expect(AGENT_ROLE_HEARTBEATS.supervisor).toEqual({ intervalSec: 900, skipTimerWhenNoActionableWork: false });
    expect(AGENT_ROLE_CHARTERS.chief_of_staff).toContain("Boss");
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
 * A researcher hired with no web access cannot research, and on MARKET-2 that was discovered a whole run too
 * late. The role is the thing that knows what the role needs; the agent doing the hiring should not have to.
 */
describe("what a role needs to do its job", () => {
  it("covers every role, so a new one cannot be added without deciding", () => {
    expect(Object.keys(AGENT_ROLE_CAPABILITIES).sort()).toEqual([...AGENT_ROLES].sort());
  });

  it("gives the web to the roles whose charter is about reading the outside, and to no others", () => {
    const withWeb = AGENT_ROLES.filter((role) => AGENT_ROLE_CAPABILITIES[role].webAccess).sort();
    // The Chief checks a platform's rule before telling the Boss what the road is (P10a discovery).
    expect(withWeb).toEqual(["chief_of_staff", "cmo", "researcher", "security"]);
  });

  /** The claim the list is built on, asserted rather than left in a comment: the charter says it first. */
  it("the researcher's charter is the reason it has the web", () => {
    expect(AGENT_ROLE_CHARTERS.researcher).toContain("Finding out what is true: sources, evidence");
  });

  const WEB = ["model", "webAccess"];

  it("fills what a hire left unsaid", () => {
    expect(harnessConfigForRole("researcher", {}, WEB)).toEqual({ webAccess: true });
    expect(harnessConfigForRole("engineer", {}, WEB)).toEqual({ webAccess: false });
    expect(harnessConfigForRole("researcher", { model: "opus" }, WEB)).toEqual({ model: "opus", webAccess: true });
  });

  /** A suggestion that overrode a decision would be a rule wearing a suggestion's name. */
  it("never overrides a hire that decided for itself", () => {
    expect(harnessConfigForRole("researcher", { webAccess: false }, WEB)).toEqual({ webAccess: false });
    expect(harnessConfigForRole("engineer", { webAccess: true }, WEB)).toEqual({ webAccess: true });
  });

  /**
   * A harness with no such option gets nothing — not even `false`. The executor tells "configured nothing" apart
   * from "configured something that does not work", and a stray key makes every agent look like the second.
   */
  it("writes nothing into a harness that has no such option", () => {
    expect(harnessConfigForRole("researcher", {}, ["model", "command"])).toEqual({});
    expect(harnessConfigForRole("researcher", {}, [])).toEqual({});
  });
});
/**
 * A company with a Chief of Staff has no CEO, so every researcher she hired reported to nobody: their finished
 * work went past her to the Boss's inbox, and the Boss got the review queue of a team he had never met.
 */
describe("pickDefaultManager", () => {
  const chief = { id: "c", role: "chief_of_staff" as const, status: "active" };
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

/**
 * What to do when a check needs something nobody has.
 *
 * The rule against recording a sign-off nobody gave was right, and its remedy was "say what you need and wait".
 * So three companies in a row stopped dead: one agent waited six hours on a printer the Boss does not own,
 * another on QGIS, and a third wrote "The Boss accepted the physical print and fold test" instead, which is the
 * fabricated record the rule exists to prevent. Waiting was the only move the charter left.
 */
describe("a check that needs something the agent does not have", () => {
  it("tells the agent to deliver the rest and write down the gap, not to stop the company", () => {
    expect(HOW_YOU_WORK).toContain("do not stop the company to wait for it");
    expect(HOW_YOU_WORK).toContain("which check was not run");
    expect(HOW_YOU_WORK).toContain("who has to run it");
  });

  it("still forbids recording a decision nobody made, and no longer answers it with waiting", () => {
    expect(HOW_YOU_WORK).toContain("Never write that a person approved, accepted, decided or confirmed anything");
    expect(HOW_YOU_WORK).not.toContain("say what you need and wait");
  });
});

/**
 * A date nobody set.
 *
 * The rule ended "An objective's key results have real dates, because the outside world has them", which told
 * an agent a key result ought to carry a real-looking date. So it chose one. A company finished every project
 * in one morning while its projects table read "target: 23 November" on five rows.
 */
describe("the date on a number", () => {
  it("is one somebody outside set, or today, and never a deadline the agent chose", () => {
    expect(HOW_YOU_WORK).toContain("A key result's date is one somebody outside this company set");
    expect(HOW_YOU_WORK).toContain("the date is today");
    expect(HOW_YOU_WORK).toContain("Never choose a date because it looks like a reasonable");
  });

  it("no longer tells the agent that key results have real dates because the world has them", () => {
    expect(HOW_YOU_WORK).not.toContain("because the outside world has them");
  });
});
