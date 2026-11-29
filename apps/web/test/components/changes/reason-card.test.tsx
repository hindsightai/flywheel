import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReasonChanges } from "@hindsight-os/shared";
import { api, company, ids, me } from "@test/fixtures";
import { apiError, mockFetch, pendingFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { ReasonCard } from "../../../src/components/changes/reason-card";
import { leadTask, leadTaskId, planRevision, proposedRule, reasonChanges, skillVersionChange, stageChange, subtask } from "../../../src/components/changes/test-fixtures";
import { noteReason, pipelineId, stageIds, stageSkillId } from "../../../src/components/pipelines/test-fixtures";
import { detail, skill } from "../../../src/components/skills/test-fixtures";
import { stagedFunction, team } from "../../../src/components/teams/test-fixtures";

/** The card of 1 reason: what the team did with a note or a rule of the person. The texts are placeholders. */
const base = api(`/companies/${ids.company}`);
const byTask = `${base}/reason-changes?taskId=${leadTaskId}`;

type Props = Partial<Parameters<typeof ReasonCard>[0]>;

function show(body: ReasonChanges, props: Props = {}, extra: MockRoute[] = []) {
  const calls = mockFetch([
    ...extra,
    { path: byTask, body: () => body },
    { path: api("/me"), body: me() },
    { path: `${base}/skills`, body: { items: [skill({ id: stageSkillId, name: "sorting-a-request", currentVersion: 2 })] } },
    { path: `${base}/business-functions`, body: { items: [stagedFunction({ name: "Support", slug: "support" })] } },
    { path: `${base}/teams`, body: { items: [team()] } },
  ]);
  renderWithProviders(<ReasonCard query={{ taskId: leadTaskId }} {...props} />, { company: company() });
  return calls;
}
const row = async (kind: string) => {
  await screen.findByText(/^The team made \d+ changes?\.$/);
  return document.querySelector<HTMLElement>(`li[data-kind="${kind}"]`)!;
};

describe("the card of a reason, before the answer", () => {
  it("says that it loads", () => {
    pendingFetch();
    renderWithProviders(<ReasonCard query={{ taskId: leadTaskId }} />, { company: company() });
    expect(screen.getByLabelText("Hindsight OS reads what the team did.")).toHaveAttribute("aria-busy", "true");
  });

  it("gives the reason of a failed request, and reads again when the person asks", async () => {
    const calls = mockFetch([{ path: api("/me"), body: me() }, { path: byTask, status: 500, body: apiError("internal", "The server did not answer.") }]);
    renderWithProviders(<ReasonCard query={{ taskId: leadTaskId }} />, { company: company() });
    expect(await screen.findByRole("alert")).toHaveTextContent("What the team did with this did not load: The server did not answer.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(calls.filter((call) => call.url === byTask)).toHaveLength(2));
  });

  it("reads a note by its source id", async () => {
    const calls = mockFetch([{ path: api("/me"), body: me() }, { path: `${base}/reason-changes?noteSourceId=comment%3A1`, body: reasonChanges({ stayedOnItsTask: true, leadTask: null }) }]);
    renderWithProviders(<ReasonCard query={{ noteSourceId: "comment:1" }} />, { company: company() });
    expect(await screen.findByText("This note stayed on its task.")).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith("noteSourceId=comment%3A1"))).toBe(true);
  });
});

describe("the words of the person on the card", () => {
  it("quotes the note of the reader, with the date and the task that the note is on", async () => {
    show(reasonChanges());
    expect(await screen.findByRole("heading", { level: 2, name: "What the team did with your note" })).toBeInTheDocument();
    expect(screen.getByText("Put the full link to the preview at the top.").tagName).toBe("BLOCKQUOTE");
    expect(screen.getByText(/You wrote this note on Nov 23, 2026\. It is on this task:/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "LongMemEval explained" })).toHaveAttribute("href", "/c/acme/tasks/ACME-3");
  });

  it("gives the writer of a note that another person wrote", async () => {
    show(reasonChanges({ reason: noteReason({ personName: "Dana" }) }));
    expect(await screen.findByRole("heading", { name: "What the team did with the note of Dana" })).toBeInTheDocument();
    expect(screen.getByText(/Dana wrote this note on Nov 23, 2026\./)).toBeInTheDocument();
  });

  it("says that the note is gone when the server can no longer read it", async () => {
    show(reasonChanges({ reason: noteReason({ text: null, writtenOn: null }) }));
    expect(await screen.findByText("Hindsight OS can no longer read this note.")).toBeInTheDocument();
    expect(document.querySelector("blockquote")).toBeNull();
  });

  it("leaves the quote out where the words of the person are above the card", async () => {
    show(reasonChanges(), { quoted: false });
    await screen.findByRole("heading", { name: "What the team did with your note" });
    expect(document.querySelector("blockquote")).toBeNull();
  });

  it.each([
    ["rule_made", "What the team did with your new rule", "You made this rule on Nov 23, 2026. It is for each stage."],
    ["rule_removed", "What the team did after you removed a rule", "You removed this rule on Nov 23, 2026. It is for each stage."],
  ] as const)("changes the title and the line under the quote for a reason of the kind %s", async (kind, title, line) => {
    show(reasonChanges({ reason: noteReason({ kind, text: "Each request has a priority.", noteSourceId: null, writtenOn: null, rule: { id: ids.task2, stageKey: null, textBefore: null } }), sorting: null }));
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.getByText("Each request has a priority.").tagName).toBe("BLOCKQUOTE");
    expect(screen.getByText(line)).toBeInTheDocument();
  });

  it("gives the stage of a changed rule, and the text of the rule before the change", async () => {
    show(reasonChanges({ reason: noteReason({ kind: "rule_changed", text: "Each request has a priority.", noteSourceId: null, writtenOn: null, rule: { id: ids.task2, stageKey: "triage", textBefore: "Each request has an owner." } }), sorting: null }));
    expect(await screen.findByRole("heading", { name: "What the team did with your changed rule" })).toBeInTheDocument();
    expect(screen.getByText("You changed this rule on Nov 23, 2026. It is for the stage triage.")).toBeInTheDocument();
    expect(screen.getByText("The rule before the change: Each request has an owner.")).toBeInTheDocument();
  });
});

describe("the states of the card", () => {
  it("says that a note stayed on its task, and that nothing changed for later work", async () => {
    show(reasonChanges({ stayedOnItsTask: true, leadTask: null, sorting: { answer: "this-work", confidence: 0.88 } }));
    expect(await screen.findByText("This note stayed on its task.")).toBeInTheDocument();
    expect(screen.getByText("The team read it as a note about this piece of work only.")).toBeInTheDocument();
    expect(screen.getByText("Nothing changed for later work.")).toBeInTheDocument();
    expect(screen.getByText("No stage, skill, plan or rule changed.")).toBeInTheDocument();
  });

  it("does not show the answer of the sorting model or its confidence", async () => {
    show(reasonChanges({ changes: [skillVersionChange()] }));
    await screen.findByText("The team made 1 change.");
    expect(screen.queryByText(/general|0\.93|93/)).toBeNull();
  });

  it("says who has an open task of the lead, with the status and a link, and shows no change", async () => {
    show(reasonChanges({ leadTask: leadTask({ status: "in_progress", resolution: null }), changes: [skillVersionChange()] }));
    expect(await screen.findByText("Editor has the task and has not finished it.")).toBeInTheDocument();
    expect(screen.getByText("In progress")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the task ACME-7" })).toHaveAttribute("href", "/c/acme/tasks/ACME-7");
    expect(screen.queryByText(/The team made/)).toBeNull();
    expect(screen.queryByText(/closed the task/)).toBeNull();
  });

  it("says that nobody has an open task with no assignee", async () => {
    show(reasonChanges({ leadTask: leadTask({ status: "todo", resolution: null, assignee: null }) }));
    expect(await screen.findByText("Nobody has the task now, and it is not finished.")).toBeInTheDocument();
  });

  it("gives no link to the lead's task on the page of that task", async () => {
    show(reasonChanges(), { leadTaskStamp: "2026-11-23T10:00:00.000Z" });
    await screen.findByText("What Editor wrote when it closed the task");
    expect(screen.queryByRole("link", { name: /Open the task/ })).toBeNull();
  });

  it("shows the closing words of the lead before the changes", async () => {
    show(reasonChanges({ changes: [skillVersionChange(), stageChange()] }));
    await screen.findByText("The team made 2 changes.");
    const steps = [...document.querySelectorAll<HTMLElement>("ol > li")];
    expect(steps).toHaveLength(2);
    expect(steps[0]).toHaveTextContent("What Editor wrote when it closed the task");
    expect(steps[0]).toHaveTextContent("The skill of the stage Triage says it now.");
    expect(steps[1]).toHaveTextContent("The team made 2 changes.");
    expect(steps[1]).toHaveTextContent("You can compare each version of a skill with the version before, and go back.");
  });

  it("says that the team changed nothing, with the closing words of the lead", async () => {
    show(reasonChanges());
    expect(await screen.findByText("The team changed nothing.")).toBeInTheDocument();
    expect(screen.getByText("The skill of the stage Triage says it now.")).toBeInTheDocument();
    expect(screen.getByText("The words of Editor say why.")).toBeInTheDocument();
  });

  it("says that the lead wrote nothing when the done task has no closing words", async () => {
    show(reasonChanges({ leadTask: leadTask({ resolution: null }) }));
    expect(await screen.findByText("Editor closed the task and wrote nothing.")).toBeInTheDocument();
    expect(screen.getByText("The team changed nothing.")).toBeInTheDocument();
    expect(screen.queryByText(/say why/)).toBeNull();
  });
});

describe("the row of each kind of change", () => {
  it("shows a version of a skill with its stage, its counts and the 2 buttons when it is the current version", async () => {
    show(reasonChanges({ changes: [skillVersionChange()] }));
    const item = await row("skill_version");
    expect(within(item).getByRole("link", { name: "Support, stage Triage" })).toHaveAttribute("href", `/c/acme/pipelines/${pipelineId}/settings?stage=${stageIds.triage}`);
    expect(within(item).getByText("The skill sorting-a-request, version 2. Changed 2 of 6 parts.")).toBeInTheDocument();
    expect(within(item).getByRole("button", { name: "Compare with version 1" })).toBeInTheDocument();
    expect(await within(item).findByRole("button", { name: "Go back to version 1" })).toBeInTheDocument();
  });

  it("offers no way back when the skill has a newer version", async () => {
    show(reasonChanges({ changes: [skillVersionChange({ versionNumber: 1, versionBefore: null, parts: { added: 3, changed: 0, removed: 0, partsBefore: 0 }, stages: [] }), skillVersionChange({ versionNumber: 3, versionBefore: 2 })] }));
    await screen.findByText("The team made 2 changes.");
    const [first, third] = [...document.querySelectorAll<HTMLElement>('li[data-kind="skill_version"]')];
    expect(within(first!).getByText("No stage uses this skill now.")).toBeInTheDocument();
    expect(within(first!).getByText("The skill sorting-a-request, version 1. This is the first version of the skill.")).toBeInTheDocument();
    expect(within(first!).queryByRole("button")).toBeNull();
    expect(within(third!).getByRole("button", { name: "Compare with version 2" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Go back/ })).toBeNull());
  });

  it("opens the compare of a version with the version before", async () => {
    show(reasonChanges({ changes: [skillVersionChange()] }), {}, [
      { path: `${base}/skills/${stageSkillId}/versions/2/compare?against=1`, body: { skillId: stageSkillId, versionNumber: 2, against: 1, parts: [{ heading: "Sort the request", status: "same", before: "# Sort the request\n\nRead it.", after: "# Sort the request\n\nRead it." }] } },
    ]);
    await userEvent.click(within(await row("skill_version")).getByRole("button", { name: "Compare with version 1" }));
    expect(await screen.findByRole("dialog", { name: "Version 1 and version 2 of sorting-a-request" })).toBeInTheDocument();
  });

  it("goes back to the version before after the person confirms, and reads the card again", async () => {
    const calls = show(reasonChanges({ changes: [skillVersionChange()] }), {}, [{ method: "POST", path: `${base}/skills/${stageSkillId}/versions/1/reset`, status: 200, body: detail({ id: stageSkillId }) }]);
    await userEvent.click(await within(await row("skill_version")).findByRole("button", { name: "Go back to version 1" }));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Go back to version 1" }));
    await waitFor(() => expect(calls.filter((call) => call.url === byTask)).toHaveLength(2));
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/versions/1/reset"))).toBe(true);
  });

  it("shows a change to a stage with the field, the earlier value and the new value", async () => {
    show(reasonChanges({ changes: [stageChange()] }));
    const item = await row("stage_change");
    expect(within(item).getByRole("link", { name: "Stage Working" })).toHaveAttribute("href", `/c/acme/pipelines/${pipelineId}/settings?stage=${stageIds.working}`);
    expect(within(item).getByText("What this stage hands over changed.")).toBeInTheDocument();
    expect(within(item).getByText("Earlier").nextElementSibling).toHaveTextContent("A sorted request.");
    expect(within(item).getByText("Now").nextElementSibling).toHaveTextContent("A sorted request with its priority.");
  });

  it("shows a version of the plan with its note, and links to the plan page", async () => {
    show(reasonChanges({ changes: [planRevision()] }));
    const item = await row("document_revision");
    expect(await within(item).findByRole("link", { name: "The plan of Support" })).toHaveAttribute("href", "/c/acme/f/support/plan");
    expect(within(item).getByText("Version 20. The stage Triage says it now, so the plan does not repeat it.")).toBeInTheDocument();
  });

  it("shows a document of the organization by its title, with no link", async () => {
    show(reasonChanges({ changes: [planRevision({ document: { id: ids.task2, title: "Style guide", key: "style-guide", ownerKind: "company", ownerId: ids.company }, revisionNumber: 3, note: null })] }));
    const item = await row("document_revision");
    expect(within(item).getByText("Style guide")).toBeInTheDocument();
    expect(within(item).getByText("Version 3.")).toBeInTheDocument();
    expect(within(item).queryByRole("link")).toBeNull();
  });

  it.each([
    ["proposed", "Waits for your answer"],
    ["accepted", "Accepted"],
    ["dropped", "Not accepted"],
  ] as const)("shows a proposed rule with the status %s, and links to the rules of the team", async (status, label) => {
    show(reasonChanges({ changes: [proposedRule({ status })] }));
    const item = await row("proposed_rule");
    expect(within(item).getByText("The team proposed a rule.")).toBeInTheDocument();
    expect(within(item).getByText(label)).toBeInTheDocument();
    expect(within(item).getByText("Each request has a priority.")).toBeInTheDocument();
    expect(await within(item).findByRole("link", { name: "Open the rules" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings/rules");
  });

  it("shows a task that another agent has, with the assignee, the status and a link", async () => {
    show(reasonChanges({ changes: [subtask()] }));
    const item = await row("subtask");
    expect(within(item).getByRole("link", { name: "ACME-9 Sort the open requests again" })).toHaveAttribute("href", "/c/acme/tasks/ACME-9");
    expect(within(item).getByText("Writer has this task.")).toBeInTheDocument();
    expect(within(item).getByText("In progress")).toBeInTheDocument();
  });
});
