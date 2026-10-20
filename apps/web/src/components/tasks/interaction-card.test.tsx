import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TaskInteraction } from "@hindsight-os/shared";
import { api, company, ids, interaction } from "@/test/fixtures";
import { mockFetch, type RecordedCall } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { InteractionCard } from "./interaction-card";

const base = api(`/companies/${ids.company}`);
const verb = (name: string) => `${base}/interactions/${ids.interaction}/${name}`;

function open(row: TaskInteraction): RecordedCall[] {
  const calls = mockFetch([
    { method: "POST", path: verb("respond"), body: () => ({ ...row, status: "answered" }) },
    { method: "POST", path: verb("accept"), body: () => ({ ...row, status: "accepted" }) },
    { method: "POST", path: verb("reject"), body: () => ({ ...row, status: "rejected" }) },
    { method: "POST", path: verb("verdicts"), body: () => ({ ...row, status: "answered" }) },
  ]);
  renderWithProviders(<InteractionCard interaction={row} companyId={ids.company} />, { company: company() });
  return calls;
}

const questions = (overrides: Record<string, unknown> = {}) =>
  interaction({
    kind: "questions",
    title: "Which name?",
    payload: {
      questions: [
        { id: "name", prompt: "Which name should we use?", selectionMode: "single", required: true, allowOther: false, options: [{ id: "acme", label: "Acme" }, { id: "beta", label: "Beta" }] },
        { id: "channels", prompt: "Which channels?", selectionMode: "multi", required: false, allowOther: false, options: [{ id: "li", label: "LinkedIn" }, { id: "x", label: "X" }] },
      ],
      ...overrides,
    },
  });

describe("InteractionCard", () => {
  it("asks a questions card one control per question: a radio group for single, checkboxes for multi, and one Submit", async () => {
    const calls = open(questions());
    expect(screen.getAllByRole("radiogroup")).toHaveLength(1);
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
    await userEvent.click(screen.getByRole("radio", { name: "Acme" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "LinkedIn" }));
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("respond"))?.body).toEqual({ answers: [{ questionId: "name", optionIds: ["acme"] }, { questionId: "channels", optionIds: ["li"] }] }));
  });

  it("offers the free-text field only when the question allows it", async () => {
    const { unmount } = renderWithProviders(<InteractionCard interaction={questions()} companyId={ids.company} />, { company: company() });
    expect(screen.queryByLabelText("Something else")).toBeNull();
    unmount();
    const withOther = questions({ questions: [{ id: "name", prompt: "Which name should we use?", selectionMode: "single", required: true, allowOther: true, options: [{ id: "acme", label: "Acme" }] }] });
    const calls = open(withOther);
    await userEvent.type(screen.getByLabelText("Something else"), "Something better");
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("respond"))?.body).toEqual({ answers: [{ questionId: "name", optionIds: [], otherText: "Something better" }] }));
  });

  it("puts the agent's own words on a confirmation and will not take a refusal without a reason", async () => {
    const calls = open(
      interaction({
        kind: "confirmation",
        title: "Delete the old files?",
        payload: { prompt: "Delete the old files?", details: "47 files under /archive.", acceptLabel: "Delete them", rejectLabel: "Keep them", rejectRequiresReason: true },
      }),
    );
    expect(screen.getByText("Delete the old files?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete them" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep them" }));
    expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Why?"), "We still need them.");
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("reject"))?.body).toEqual({ reason: "We still need them." }));
  });

  it("pre-ticks the options a checkbox confirmation suggests and accepts what is left ticked", async () => {
    const calls = open(
      interaction({
        kind: "checkbox_confirmation",
        title: "Which files should go?",
        payload: { prompt: "Which files should go?", details: "", acceptLabel: "Delete these", rejectLabel: "Keep them all", rejectRequiresReason: false, options: [{ id: "a", label: "notes.md" }, { id: "b", label: "old.md" }], defaultSelectedOptionIds: ["a"], minSelected: 1 },
      }),
    );
    expect(screen.getByRole("checkbox", { name: "notes.md" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "old.md" })).not.toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "old.md" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete these" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("accept"))?.body).toEqual({ selectedOptionIds: ["a", "b"] }));
  });

  it("gives every item its three verdicts and asks why on a reject", async () => {
    const calls = open(
      interaction({
        kind: "item_verdicts",
        title: "Review the drafts",
        payload: { prompt: "Review the drafts", items: [{ id: "one", label: "Draft one" }, { id: "two", label: "Draft two" }], verdicts: ["approve", "reject", "defer"], requireReasonOn: ["reject"] },
      }),
    );
    expect(screen.getAllByRole("radiogroup")).toHaveLength(2);
    await userEvent.click(screen.getByRole("radio", { name: "Draft one: Approve" }));
    await userEvent.click(screen.getByRole("radio", { name: "Draft two: Reject" }));
    expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Draft two: Why?"), "Off brief.");
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() =>
      expect(calls.find((c) => c.url === verb("verdicts"))?.body).toEqual({ verdicts: [{ id: "one", verdict: "approve", reason: "" }, { id: "two", verdict: "reject", reason: "Off brief." }] }),
    );
  });

  it("lists suggested tasks with a tick each and creates the ones left ticked", async () => {
    const calls = open(
      interaction({
        kind: "suggested_tasks",
        title: "Two follow-ups",
        payload: { prompt: "Create these tasks?", tasks: [{ clientKey: "k1", title: "Book the studio", description: "", priority: 0, assignee: null, projectId: null, parentClientKey: null }, { clientKey: "k2", title: "Draft the script", description: "", priority: 0, assignee: null, projectId: null, parentClientKey: null }] },
      }),
    );
    expect(screen.getByRole("checkbox", { name: "Book the studio" })).toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "Draft the script" }));
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("accept"))?.body).toEqual({ selectedClientKeys: ["k1"] }));
  });

  it("renders an answered card read-only, and offers no Dismiss and no Cancel anywhere", async () => {
    const answered = interaction({
      kind: "questions",
      title: "Which name?",
      status: "answered",
      payload: { questions: [{ id: "name", prompt: "Which name should we use?", selectionMode: "single", required: true, allowOther: false, options: [{ id: "acme", label: "Acme" }] }] },
      result: { answers: [{ questionId: "name", optionIds: ["acme"], otherText: "" }] },
      resolvedBy: { kind: "user", id: ids.operator },
      resolvedAt: "2026-10-19T10:00:00.000Z",
    });
    open(answered);
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /dismiss/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /cancel/i })).toBeNull();
  });
});
