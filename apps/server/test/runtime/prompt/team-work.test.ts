import { buildRunPrompt } from "../../../src/runtime/prompt";
import { base, sectionNamed } from "./base";
import { kinds } from "./fixtures";

describe("the open work of the team, on a run with no task", () => {
  const tasks = kinds["no-task-lead"]!.teamWork!.tasks;
  const section = (leads: boolean) => sectionNamed(buildRunPrompt({ ...base, task: null, wakeReason: "timer", wakeComments: [], teamWork: { leads, tasks } }).prompt, "## Your team's open work").trimEnd().split("\n");

  it("says that the agent leads the team, then lists the tasks", () => {
    expect(section(true)[1]).toBe("- You lead this team.");
    expect(section(true)[2]).toMatch(/^- \S+ ".*": /);
  });

  it("says that the agent is a member of the team", () => {
    expect(section(false)[1]).toBe("- You are a member of this team.");
  });

  it("holds no method", () => {
    expect(`${section(true).join("\n")}\n${section(false).join("\n")}`).not.toMatch(/create_task|update_task|block_task|Get each open task moving|Work any task/);
  });
});

describe("the runtime faults of the team", () => {
  it("says what the server does, and gives no order", () => {
    const { prompt } = buildRunPrompt({ ...base, teamRuntimeFaults: [{ agent: "Wren", task: "ACME-7", error: "spawn ENOENT", fix: null }] });
    expect(sectionNamed(prompt, "## Runtime faults on your team").split("\n")[1]).toBe("The server recorded these faults in your teammates' own runtime. The server handles each one. When a fault has a fix, the server has asked the person for that fix on one card. When a fault has no fix, the server retries and shows the problem where it shows its own health.");
  });
});

describe("the page of a lead", () => {
  it("states why the server woke the lead, and gives no order", () => {
    const { prompt } = buildRunPrompt({ ...base, wakeReason: "supervision", wakePayload: { stalls: [] } });
    expect(sectionNamed(prompt, "## Why you run").split("\n")[1]).toBe("The server woke you as the lead of your team. The list below gives the tasks and the agents that stopped.");
  });
});
