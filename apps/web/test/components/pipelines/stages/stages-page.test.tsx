import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { agent, api, company, ids } from "@test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { StagesPage } from "../../../../src/components/pipelines/stages/stages-page";
import { pipeline, pipelineId, skillVersionItem, stage, stageChangeItem, stageHistory, stageIds, stageInFull, stageSkillId } from "../../../../src/components/pipelines/test-fixtures";
import { detail, skill } from "../../../../src/components/skills/test-fixtures";
import { rule, rulesPath, stagedFunction, team } from "../../../../src/components/teams/test-fixtures";

const base = api(`/companies/${ids.company}`);
const stagePath = (key: keyof typeof stageIds) => `${base}/pipelines/${pipelineId}/stages/${stageIds[key]}`;
const historyPath = (key: keyof typeof stageIds) => `${stagePath(key)}/history`;
const used = skill({ id: stageSkillId, slug: "sorting-a-request", name: "sorting-a-request", teamId: team().id });
const on = skill({ id: ids.task1, slug: "writing-a-draft", name: "writing-a-draft" });
const off = skill({ id: ids.task2, slug: "reading-a-draft", name: "reading-a-draft", enabled: false });
const builtIn = skill({ id: ids.task3, slug: "memory-protocol", name: "memory-protocol", builtIn: true });
const copyOfBuiltIn = skill({ id: ids.document, slug: "memory-protocol", name: "the-memory-of-the-team", teamId: team().id });
const withSkill = () => pipeline({ stages: [stage("triage", { skillId: stageSkillId, ownerAgentId: ids.writer, ownerAgentName: "Wren Ito", description: "A sorted request." }), stage("working"), stage("done")] });

const routes = (extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/pipelines/${pipelineId}`, body: withSkill() },
  { path: `${base}/pipelines/${pipelineId}/health`, body: { pipelineId, stages: [{ stageId: stageIds.triage, stageName: "Triage", openCount: 3, oldestEnteredAt: null, overdueCount: 2, blockedCount: 1 }] } },
  { path: `${base}/business-functions`, body: { items: [stagedFunction()] } },
  { path: `${base}/teams`, body: { items: [team()] } },
  { path: rulesPath, body: { items: [] } },
  { path: `${base}/agents`, body: { items: [agent({ id: ids.writer, name: "Wren Ito" }), agent({ id: ids.cmo, name: "Mara Voss" })] } },
  { path: `${base}/skills`, body: { items: [used, on, off, builtIn, copyOfBuiltIn] } },
  { path: historyPath("triage"), body: stageHistory() },
  { path: historyPath("working"), body: stageHistory({ stage: stageInFull({ key: "working", name: "Working", position: 1, skill: null, nextStageKeys: ["done"], goesBackTo: "triage" }), skillText: null, items: [] }) },
  { path: historyPath("done"), body: stageHistory({ stage: stageInFull({ key: "done", name: "Done", position: 2, isLast: true, skill: null, nextStageKeys: [] }), skillText: null, items: [] }) },
];

function show(extra: MockRoute[] = []) {
  const calls = mockFetch(routes(extra));
  renderWithProviders(<StagesPage pipelineId={pipelineId} />, { company: company() });
  return calls;
}
const openStage = async (name: RegExp) => userEvent.click(await screen.findByRole("button", { name }));
const patchOf = (calls: ReturnType<typeof mockFetch>) => calls.filter((call) => call.method === "PATCH").map((call) => ({ url: call.url, body: call.body }));

describe("the stages page", () => {
  it("shows the stages in order, opens the first stage, and reads the history of that stage only", async () => {
    const calls = show();
    const order = (await screen.findByRole("heading", { name: "Order" })).parentElement!;
    expect(within(order).getAllByRole("button", { name: /^(Triage|Working|Done)/ }).map((button) => button.textContent)).toEqual(["TriageWren Itosorting-a-request", "WorkingNo ownerNo skill", "DoneNo ownerNo skill"]);
    expect(within(order).getByRole("button", { name: /^Triage/ })).toHaveAttribute("aria-current", "true");
    expect(await screen.findByRole("heading", { level: 2, name: "Triage" })).toBeInTheDocument();
    await screen.findByTestId("skill-text");
    expect(calls.filter((call) => call.url.endsWith("/history")).map((call) => call.url)).toEqual([historyPath("triage")]);
  });

  it("opens on the stage that the link gives", async () => {
    globalThis.__hosTestSearch = `stage=${stageIds.working}`;
    const calls = show();
    expect(await screen.findByRole("heading", { level: 2, name: "Working" })).toBeInTheDocument();
    await waitFor(() => expect(calls.some((call) => call.url === historyPath("working"))).toBe(true));
    expect(calls.some((call) => call.url === historyPath("triage"))).toBe(false);
  });

  it("reads the history of another stage when the person opens that stage", async () => {
    const calls = show();
    await openStage(/^Working/);
    expect(await screen.findByRole("heading", { level: 2, name: "Working" })).toBeInTheDocument();
    await waitFor(() => expect(calls.some((call) => call.url === historyPath("working"))).toBe(true));
  });

  it("shows the parts of a stage in order, with the headings of the page in order", async () => {
    show();
    await screen.findByTestId("skill-text");
    const section = screen.getByTestId(`stage-${stageIds.triage}`);
    expect(within(section).getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Owner", "What this stage hands over", "How the owner does this stage", "What changed in this stage", "Place in the order"]);
    expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["Stages"]);
  });

  it("shows the owner, the description, and the count of open, late and stuck work", async () => {
    show();
    const section = await screen.findByTestId(`stage-${stageIds.triage}`);
    expect(within(section).getByText("Wren Ito")).toBeInTheDocument();
    expect(within(section).getByText("A sorted request.")).toBeInTheDocument();
    expect(await within(section).findByText("3 open")).toBeInTheDocument();
    expect(within(section).getByText("2 late")).toBeInTheDocument();
    expect(within(section).getByText("1 stuck")).toBeInTheDocument();
  });

  it("shows the skill of the stage in full, with no frontmatter, and a link to the page of the skill", async () => {
    show();
    const text = await screen.findByTestId("skill-text");
    expect(text).toHaveTextContent("# Sort the request Read the request first.");
    expect(text).not.toHaveTextContent("description:");
    const section = screen.getByTestId(`stage-${stageIds.triage}`);
    expect(within(section).getByText("sorting-a-request")).toBeInTheDocument();
    expect(within(section).getByText("Team skill")).toBeInTheDocument();
    expect(within(section).getByText("Open this when your task is the Triage stage.")).toBeInTheDocument();
    expect(within(section).getByText("Version 2. Editor wrote it on Nov 23.")).toBeInTheDocument();
    expect(within(section).getByRole("link", { name: "Open the skill to change it" })).toHaveAttribute("href", `/c/acme/skills/studio/${stageSkillId}`);
  });

  it("says that a task of the stage reads the skill, and gives each agent that holds the skill", async () => {
    show([{ path: `${base}/skills`, body: { items: [{ ...used, agentIds: [ids.writer, ids.cmo] }] } }]);
    expect(await screen.findByText("An agent reads this skill in each task of this stage. Wren Ito and Mara Voss hold this skill and read it in each task.")).toBeInTheDocument();
  });

  it("gives no agent for a skill that no agent holds", async () => {
    show();
    expect(await screen.findByText("An agent reads this skill in each task of this stage.")).toBeInTheDocument();
  });

  it("shows a history row for each version of the skill", async () => {
    show();
    expect(await screen.findByText("Editor wrote version 2 of the skill.")).toBeInTheDocument();
    expect(screen.getByText("Hindsight OS installed version 1 of the skill.")).toBeInTheDocument();
  });

  it("loads the next page of the history when the person asks for more", async () => {
    const calls = show([
      { path: historyPath("triage"), body: stageHistory({ items: [skillVersionItem()], nextBefore: "version:2" }) },
      { path: `${historyPath("triage")}?before=version%3A2`, body: stageHistory({ items: [stageChangeItem()] }) },
    ]);
    await userEvent.click(await screen.findByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Editor changed what this stage hands over.")).toBeInTheDocument();
    expect(screen.getByText("Editor wrote version 2 of the skill.")).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith("/history?before=version%3A2"))).toBe(true);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("reads the history again after the person goes back to the version before", async () => {
    const calls = show([{ method: "POST", path: `${base}/skills/${stageSkillId}/versions/1/reset`, status: 200, body: detail({ id: stageSkillId }) }]);
    const reads = () => calls.filter((call) => call.url === historyPath("triage")).length;
    await userEvent.click(await screen.findByRole("button", { name: "Go back to version 1" }));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Go back to version 1" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/versions/1/reset"))).toBe(true));
    await waitFor(() => expect(reads()).toBe(2));
  });

  it("says so when a stage has no owner, no description, no skill and no history", async () => {
    show();
    await openStage(/^Working/);
    const section = await screen.findByTestId(`stage-${stageIds.working}`);
    expect(within(section).getByText("This stage has no owner. Choose the agent that does this stage.")).toBeInTheDocument();
    expect(within(section).getByText("This stage has no description. Say in 1 or 2 sentences what this stage hands over.")).toBeInTheDocument();
    expect(await within(section).findByText("This stage has no skill. The owner gets no method for this stage.")).toBeInTheDocument();
    expect(within(section).getByText("Nothing changed in this stage yet.")).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Choose a skill" })).toBeInTheDocument();
  });

  it("shows the error of a failed history read, and keeps the owner and the description", async () => {
    show([{ path: historyPath("triage"), status: 500, body: apiError("internal", "The history did not load") }]);
    const section = await screen.findByTestId(`stage-${stageIds.triage}`);
    expect(await within(section).findByRole("alert")).toHaveTextContent("The history did not load");
    expect(within(section).getByText("Wren Ito")).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("shows the place of a stage: its position, the next stage, and where a change goes back to", async () => {
    show();
    await openStage(/^Working/);
    expect(await screen.findByText("Stage 2 of 3. The work goes to Done next. A change goes back to Triage.")).toBeInTheDocument();
    await openStage(/^Done/);
    expect(await screen.findByText("Stage 3 of 3. No stage follows this stage.")).toBeInTheDocument();
  });

  it("shows each rule of the stage, with a link to the rules of the team", async () => {
    show([{ path: historyPath("triage"), body: stageHistory({ stage: stageInFull({ rules: [{ text: "Sort each request in 1 hour.", roleKey: "editor", checkQuestion: null }] }) }) }]);
    const heading = await screen.findByRole("heading", { level: 3, name: "Rules for this stage" });
    const part = heading.closest("section")!;
    expect(within(part).getByText("“Sort each request in 1 hour.”")).toBeInTheDocument();
    expect(within(part).getByText("An agent reads this rule only in a task of this stage. Only an agent with the role editor reads it.")).toBeInTheDocument();
    expect(within(part).getByRole("link", { name: "Change the rules" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings/rules");
  });

  it("shows no approval in the order when no rule stops the work", async () => {
    show();
    await screen.findByRole("heading", { level: 2, name: "Triage" });
    expect(screen.queryByRole("button", { name: "Your approval" })).toBeNull();
  });

  it("shows the approval before the last stage, with the rule that stops the work", async () => {
    show([{ path: rulesPath, body: { items: [rule({ source: "entry" }), rule({ id: ids.task1, text: "A rule for the prompt.", act: null })] } }]);
    await userEvent.click(await screen.findByRole("button", { name: "Your approval" }));
    const section = await screen.findByTestId("stage-approval");
    expect(within(section).getByRole("heading", { level: 2, name: "Your approval" })).toBeInTheDocument();
    expect(within(section).getByText("A rule stops the work here. You get a request in Waiting on you. The work moves to Done when you approve it.")).toBeInTheDocument();
    expect(within(section).getByText("“Hold every video for my approval before it goes out.”")).toBeInTheDocument();
    expect(within(section).queryByText(/A rule for the prompt/)).toBeNull();
    expect(within(section).getByText("This rule came with the setup of the function. Hindsight OS stops the work itself. It does not depend on an agent.")).toBeInTheDocument();
    expect(within(section).getByRole("link", { name: "Change the rules" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings/rules");
  });
});

describe("what the person changes on the stages page", () => {
  it("offers the skills that are on, and leaves out a skill that is off and each skill with the slug of a built-in skill", async () => {
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Use another skill" }));
    expect((await screen.findAllByRole("menuitemradio")).map((item) => item.textContent)).toEqual(["None", "writing-a-draft", "sorting-a-request"]);
    expect(screen.getByRole("menuitemradio", { name: "sorting-a-request" })).toBeChecked();
  });

  it("sends the skill that the person picks, and shows the refusal of the server", async () => {
    const refusal = "A stage can use only a skill of its team or of the organization";
    const calls = show([{ method: "PATCH", path: stagePath("triage"), status: 400, body: apiError("validation_failed", refusal, { field: "skillId" }) }]);
    await userEvent.click(await screen.findByRole("button", { name: "Use another skill" }));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "writing-a-draft" }));
    await waitFor(() => expect(patchOf(calls)).toEqual([{ url: stagePath("triage"), body: { skillId: ids.task1 } }]));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(refusal, undefined));
  });

  it("takes the skill off the stage when the person picks None", async () => {
    const calls = show([{ method: "PATCH", path: stagePath("triage"), body: withSkill() }]);
    await userEvent.click(await screen.findByRole("button", { name: "Use another skill" }));
    await userEvent.click(await screen.findByRole("menuitemradio", { name: "None" }));
    await waitFor(() => expect(patchOf(calls)).toEqual([{ url: stagePath("triage"), body: { skillId: null } }]));
  });

  it("changes the owner to another agent, or to nobody", async () => {
    const calls = show([{ method: "PATCH", path: stagePath("triage"), body: withSkill() }]);
    await userEvent.click(await screen.findByRole("button", { name: "Change the owner" }));
    expect((await screen.findAllByRole("menuitemradio")).map((item) => item.textContent)).toEqual(["Nobody", "Wren Ito", "Mara Voss"]);
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Mara Voss" }));
    await waitFor(() => expect(patchOf(calls)).toEqual([{ url: stagePath("triage"), body: { ownerAgentId: ids.cmo } }]));
  });

  it("edits what the stage hands over", async () => {
    const calls = show([{ method: "PATCH", path: stagePath("triage"), body: withSkill() }]);
    await userEvent.click(await screen.findByRole("button", { name: "Edit what this stage hands over" }));
    const field = screen.getByRole("textbox", { name: "What this stage hands over" });
    expect(field).toHaveValue("A sorted request.");
    await userEvent.clear(field);
    await userEvent.type(field, "A request with its priority.");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patchOf(calls)).toEqual([{ url: stagePath("triage"), body: { description: "A request with its priority." } }]));
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "What this stage hands over" })).toBeNull());
  });

  it("renames a stage and sets its time limit under More settings", async () => {
    const calls = show([{ method: "PATCH", path: stagePath("triage"), body: withSkill() }]);
    await userEvent.click(await screen.findByRole("button", { name: "More settings" }));
    const name = screen.getByRole("textbox", { name: "Name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Sorting");
    await userEvent.click(screen.getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(patchOf(calls)).toEqual([{ url: stagePath("triage"), body: { name: "Sorting" } }]));
    const limit = screen.getByRole("spinbutton", { name: "Time limit (minutes)" });
    await userEvent.type(limit, "90");
    fireEvent.blur(limit);
    await waitFor(() => expect(patchOf(calls)[1]).toEqual({ url: stagePath("triage"), body: { slaMinutes: 90 } }));
  });

  it("removes a stage after the person confirms", async () => {
    const calls = show([{ method: "DELETE", path: stagePath("triage"), status: 200, body: withSkill() }]);
    await userEvent.click(await screen.findByRole("button", { name: "More settings" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove the stage" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove the stage Triage?" });
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove the stage" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url === stagePath("triage"))).toBe(true));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Stage removed."));
  });

  it("moves a stage 1 place later, and gives each of the 2 stages its new position", async () => {
    const calls = show([{ method: "PATCH", path: new RegExp(`${base}/pipelines/${pipelineId}/stages/`), body: withSkill() }]);
    await screen.findByTestId("skill-text");
    expect(screen.getByRole("button", { name: "Move earlier" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Move later" }));
    await waitFor(() =>
      expect(patchOf(calls)).toEqual([
        { url: stagePath("working"), body: { position: 0 } },
        { url: stagePath("triage"), body: { position: 1 } },
      ]),
    );
  });

  it("says whether work can finish in a stage", async () => {
    const calls = show([{ method: "PATCH", path: stagePath("triage"), body: withSkill() }]);
    await userEvent.click(await screen.findByRole("switch", { name: "Work can finish in this stage" }));
    await waitFor(() => expect(patchOf(calls)).toEqual([{ url: stagePath("triage"), body: { isTerminal: true } }]));
  });

  it("adds a stage at the end of the order", async () => {
    const calls = show([{ method: "POST", path: `${base}/pipelines/${pipelineId}/stages`, body: withSkill() }]);
    await userEvent.click(await screen.findByRole("button", { name: "Add a stage" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Stage name" }), "Second look");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST")?.body).toEqual({ key: "second-look", name: "Second look", description: "", position: 3, ownerAgentId: null, isTerminal: false, slaMinutes: null }));
  });

  it("changes which stage may follow which, and sends the whole graph", async () => {
    const calls = show([{ method: "PUT", path: `${base}/pipelines/${pipelineId}/transitions`, body: withSkill() }]);
    await userEvent.click(await screen.findByRole("button", { name: "Change which stage may follow which" }));
    const dialog = await screen.findByRole("dialog", { name: "Which stage may follow which" });
    expect(within(dialog).getByRole("checkbox", { name: "Triage → Working" })).toBeChecked();
    await userEvent.click(within(dialog).getByRole("checkbox", { name: "Working → Triage" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
        transitions: [
          { fromStageId: stageIds.triage, toStageId: stageIds.working },
          { fromStageId: stageIds.working, toStageId: stageIds.done },
          { fromStageId: stageIds.working, toStageId: stageIds.triage },
        ],
      }),
    );
  });

  it("deletes the pipeline of the function after the person confirms", async () => {
    const calls = show([{ method: "DELETE", path: `${base}/pipelines/${pipelineId}` }]);
    await userEvent.click(await screen.findByRole("button", { name: "Delete pipeline" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete the pipeline Support?" });
    expect(calls.some((call) => call.method === "DELETE")).toBe(false);
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete pipeline" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url === `${base}/pipelines/${pipelineId}`)).toBe(true));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Pipeline deleted."));
  });

  it("offers no control that sends work back to a stage", async () => {
    show();
    await screen.findByTestId("skill-text");
    expect(screen.getByText("When you ask for a change, the team sends the work back to the right stage. You do not choose the stage.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /send.*back/i })).toBeNull();
  });
});
