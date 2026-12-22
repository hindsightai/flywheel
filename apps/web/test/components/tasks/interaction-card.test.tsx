import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { Rule, TaskInteraction } from "@hindsightai/shared";
import { agent, api, artifact, company, ids, interaction, me } from "@test/fixtures";
import { mockFetch, type MockRoute, type RecordedCall } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { rule } from "@/components/teams/test-fixtures";
import { InteractionCard } from "../../../src/components/tasks/interaction-card";

const base = api(`/companies/${ids.company}`);
const verb = (name: string) => `${base}/interactions/${ids.interaction}/${name}`;

function open(row: TaskInteraction, routes: MockRoute[] = [{ path: api("/me"), body: me() }]): RecordedCall[] {
  const calls = mockFetch([
    ...routes,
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
  it("shows the original Inbox reply for an answer stored as a message reference", async () => {
    open(interaction({ kind: "questions", status: "answered", result: { requestMessageId: ids.interaction } }), [
      { path: base + "/mailbox/messages/" + ids.interaction, body: { threadId: ids.task1, body: "Use the weekly subscriber count." } },
    ]);
    expect(await screen.findByText("Use the weekly subscriber count.")).toBeInTheDocument();
    expect(screen.queryByText("Nothing was recorded.")).toBeNull();
    expect(screen.getByRole("link", { name: "View reply in Inbox" })).toHaveAttribute("href", expect.stringContaining(ids.task1));
  });

  it("opens version-bound decisions with the deliverable", () => {
    const row = interaction({ kind: "approve", title: "Review the article", payload: {
      title: "Review the article", effect: { kind: "complete_task", taskId: ids.task1 },
      revisionId: ids.task1, requestAttemptId: ids.interaction,
    } });
    open(row);
    expect(screen.getByRole("link", { name: "See the deliverable" }).getAttribute("href")).toContain(`/review/${row.taskId}?request=${row.id}`);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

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

  /**
   * WORKPR-14: a block's question had no options. The card showed one radio, "Something else", and its title was
   * the prompt cut at 200 characters, so the same words showed twice and the person had to pick the only choice.
   */
  it("shows a question with no options as a text box, and a title that repeats the prompt once", async () => {
    const prompt = `Can you connect Google Search Console again? ${"The team needs read access only. ".repeat(8)}`.trim();
    const calls = open(
      interaction({
        kind: "questions",
        title: `${prompt.slice(0, 120)}\u2026`,
        payload: { questions: [{ id: "answer", prompt, selectionMode: "single", required: true, allowOther: true, options: [] }] },
      }),
    );
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByRole("heading", { name: prompt })).toBeInTheDocument();
    // Shown once. The group keeps its label for a screen reader.
    expect(screen.getAllByText(prompt).filter((element) => !element.classList.contains("sr-only"))).toHaveLength(1);
    await userEvent.type(screen.getByRole("textbox", { name: "Your answer" }), "Done");
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("respond"))?.body).toEqual({ answers: [{ questionId: "answer", optionIds: [], otherText: "Done" }] }));
  });

  /** P29: four questions stacked with no numbers read as one wall. Each question carries its number. */
  it("numbers the questions", () => {
    open(questions());
    expect(screen.getByRole("group", { name: "1. Which name should we use?" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "2. Which channels?" })).toBeInTheDocument();
  });

  /** P29: "Something else" is the last option. Its box appears only when it is chosen. */
  it("offers Something else as the last option only when the question allows it, and opens its box when chosen", async () => {
    const { unmount } = renderWithProviders(<InteractionCard interaction={questions()} companyId={ids.company} />, { company: company() });
    expect(screen.queryByRole("radio", { name: "Something else" })).toBeNull();
    unmount();
    const withOther = questions({ questions: [{ id: "name", prompt: "Which name should we use?", selectionMode: "single", required: true, allowOther: true, options: [{ id: "acme", label: "Acme" }] }] });
    const calls = open(withOther);
    const radios = screen.getAllByRole("radio");
    expect(radios.map((radio) => radio.getAttribute("aria-labelledby") && document.getElementById(radio.getAttribute("aria-labelledby")!)?.textContent)).toEqual(["Acme", "Something else"]);
    expect(screen.queryByLabelText("Your answer")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Something else" }));
    await userEvent.type(screen.getByLabelText("Your answer"), "Something better");
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("respond"))?.body).toEqual({ answers: [{ questionId: "name", optionIds: [], otherText: "Something better" }] }));
  });

  it("drops the typed answer when the person picks a listed option after Something else", async () => {
    const withOther = questions({ questions: [{ id: "name", prompt: "Which name should we use?", selectionMode: "single", required: true, allowOther: true, options: [{ id: "acme", label: "Acme" }] }] });
    const calls = open(withOther);
    await userEvent.click(screen.getByRole("radio", { name: "Something else" }));
    await userEvent.type(screen.getByLabelText("Your answer"), "Something better");
    await userEvent.click(screen.getByRole("radio", { name: "Acme" }));
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("respond"))?.body).toEqual({ answers: [{ questionId: "name", optionIds: ["acme"] }] }));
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

  /** Run five: a setup question had no text field, so the answer saved was the button label. */
  it("takes the words for a question the person answers in words, and sends them as the answer", async () => {
    const calls = open(
      interaction({
        kind: "confirmation",
        title: "Which site is ours?",
        payload: { prompt: "Give the address of our site.", details: "", acceptLabel: "Save the answer", rejectLabel: "Decline", rejectRequiresReason: false, inWords: true, setup: true },
      }),
    );
    const save = screen.getByRole("button", { name: "Save the answer" });
    expect(save).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "Your answer" }), "https://hindsight.vectorize.io");
    await userEvent.click(save);
    await waitFor(() => expect(calls.find((c) => c.url === verb("accept"))?.body).toEqual({ note: "https://hindsight.vectorize.io" }));
  });

  /** PRD 4.2: the request of a proposed goal shows the goal, its hypothesis, its scheduled work and the warning. A no declines it. */
  it("shows a held goal with its hypothesis, its scheduled work and the warning, and offers a decline in place of a change", async () => {
    const detail = [
      "Agents of the team ask to set a goal.",
      "The goal: Two long pages each week.",
      'The team measures the goal with "Readers". The start is 100 on 2026-11-01. The target is 200 on 2026-12-01.',
      'It tests the hypothesis "Longer pages keep readers".',
      "No work is on the schedule for this goal yet.",
      "Warning: This goal ends before the results of its work can be read.",
    ].join("\n\n");
    const goal = interaction({
      kind: "approve",
      title: "Set a goal: Site",
      payload: { title: "Set a goal: Site", detail, effect: { kind: "set_goal", businessFunctionId: ids.functionId, goalId: ids.task1, change: null, agentId: ids.writer, reason: "Long pages test the hypothesis.", asks: [{ agentId: ids.writer, change: null, reason: "Long pages test the hypothesis." }] } },
    });
    const calls = open(goal);
    for (const words of ["The goal: Two long pages each week.", 'It tests the hypothesis "Longer pages keep readers".', "No work is on the schedule for this goal yet.", "Warning: This goal ends before the results of its work can be read."]) expect(screen.getByTestId("markdown")).toHaveTextContent(words);
    expect(screen.getByTestId("markdown")).toHaveTextContent('The team measures the goal with "Readers". The start is 100 on 2026-11-01. The target is 200 on 2026-12-01.');
    // The card says what each button does. The words of the server say only what the agents ask.
    const answers = screen.getByTestId("held-answer");
    expect(answers).toHaveTextContent("What your answer does");
    expect(answers).toHaveTextContent("Approve: the team starts work on this goal.");
    expect(answers).toHaveTextContent("Decline: the team does not work on this goal.");
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ask for a change" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("reject"))).toBeDefined());
  });

  it("says what each answer does to a change of an active goal", () => {
    const detail = ["Agents of the team ask to change an active goal.", "The goal: Two long pages each week.", "- Writer asks to change the target to 300. The reason: Readers rose faster."].join("\n\n");
    const fields = { target: 300 };
    open(interaction({ kind: "approve", title: "Change a goal: Site", payload: { title: "Change a goal: Site", detail, effect: { kind: "set_goal", businessFunctionId: ids.functionId, goalId: ids.task1, change: fields, agentId: ids.writer, reason: "Readers rose faster.", asks: [{ agentId: ids.writer, change: fields, reason: "Readers rose faster." }] } } }));
    const answers = screen.getByTestId("held-answer");
    expect(answers).toHaveTextContent("Approve: the goal changes as shown above.");
    expect(answers).toHaveTextContent("Decline: the goal stays as it is.");
    expect(answers).not.toHaveTextContent("starts work on this goal");
  });

  /** The card of each of these held acts says what Approve and Decline do. The words of the server say only what the agents ask. */
  it.each([
    ["change_pacing", { kind: "change_pacing", businessFunctionId: ids.functionId, change: { planAheadDays: 7 }, agentId: ids.writer, reason: "Plan a week ahead." }, "Approve: the settings change as shown above.", "Decline: the settings stay as they are."],
    ["decide_hypothesis", { kind: "decide_hypothesis", businessFunctionId: ids.functionId, hypothesisId: ids.task1, change: { status: "held", decision: "It held.", evidence: [] }, agentId: ids.writer, reason: "The goal was met.", asks: [{ agentId: ids.writer, change: { status: "held", decision: "It held.", evidence: [] }, reason: "The goal was met." }] }, "Approve: the hypothesis is marked Held.", "Decline: the hypothesis stays as it is."],
    ["decide_goal", { kind: "decide_goal", businessFunctionId: ids.functionId, goalId: ids.task1, status: "met", agentId: ids.writer, reason: "Readers reached 200.", asks: [{ agentId: ids.writer, status: "met", reason: "Readers reached 200." }] }, "Approve: the goal ends as met.", "Decline: the team keeps working on this goal."],
    ["schedule_work", { kind: "schedule_work", businessFunctionId: ids.functionId, agentId: ids.writer, asks: [{ agentId: ids.writer, taskId: ids.task1, startsAt: null }] }, "Approve: the schedule changes as shown above.", "Decline: the schedule stays as it is."],
  ])("says what each answer does on a held %s", (_kind, effect, approve, decline) => {
    open(interaction({ kind: "approve", title: "A held act", payload: { title: "A held act", detail: "The lead asks.", effect } }));
    const answers = screen.getByTestId("held-answer");
    expect(answers).toHaveTextContent("What your answer does");
    expect(answers).toHaveTextContent(approve);
    expect(answers).toHaveTextContent(decline);
    // The person does not need the inner workings of the team: who is told, which task closes, whose ask it is.
    expect(answers).not.toHaveTextContent(/is told|task closes|the ask of/u);
  });

  it("with 2 asks, the approve line gives the value of the ask that an approve writes", () => {
    const asks = [
      { agentId: ids.writer, status: "met", reason: "Readers reached 200." },
      { agentId: ids.cmo, status: "dropped", reason: "The site moved." },
    ];
    open(interaction({ kind: "approve", title: "End a goal: Site", payload: { title: "End a goal: Site", detail: "Agents of the team ask to end a goal.", effect: { kind: "decide_goal", businessFunctionId: ids.functionId, goalId: ids.task1, status: "dropped", agentId: ids.cmo, reason: "The site moved.", asks } } }));
    expect(screen.getByTestId("held-answer")).toHaveTextContent("Approve: the goal ends as dropped.");
  });

  it("gives no answer section to a held act with no lines for it", () => {
    open(interaction({ kind: "approve", title: "Turn testing on: Site", payload: { title: "Turn testing on: Site", detail: "The lead asks to turn testing on for Site.", effect: { kind: "change_testing", businessFunctionId: ids.functionId, tests: true, agentId: ids.writer, reason: "The team has 2 openings to compare." } } }));
    expect(screen.queryByTestId("held-answer")).toBeNull();
  });

  /** The server refuses a change on these held acts with 409. The card offers a decline in its place. */
  it.each([
    ["change_pacing", { kind: "change_pacing", businessFunctionId: ids.functionId, change: { planAheadDays: 7 }, agentId: ids.writer, reason: "Plan a week ahead." }],
    ["decide_hypothesis", { kind: "decide_hypothesis", businessFunctionId: ids.functionId, hypothesisId: ids.task1, change: { status: "held", decision: "It held.", evidence: [] }, agentId: ids.writer, reason: "The goal was met.", asks: [{ agentId: ids.writer, change: { status: "held", decision: "It held.", evidence: [] }, reason: "The goal was met." }] }],
  ])("offers a decline in place of a change on a held %s", async (_kind, effect) => {
    const calls = open(interaction({ kind: "approve", title: "A held act", payload: { title: "A held act", detail: "The lead asks.", effect } }));
    expect(screen.queryByRole("button", { name: "Ask for a change" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("reject"))).toBeDefined());
  });

  /**
   * 2026-11-30: the card of a first north star showed 2 proposals in a list, the rule, what each answer does, and the
   * proposal again in a column 25 characters wide beside an empty box. It shows the proposal once.
   */
  describe("a proposal of the north star", () => {
    const RULE_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac61";
    const ask = (statement: string, reason: string) => ({ agentId: ids.writer, change: { statement, body: null, measureKeys: ["readers"] }, reason });
    const proposal = ({ current = null, asks = [ask("More readers", "Readers matter more.")], row = {} }: { current?: Record<string, unknown> | null; asks?: ReturnType<typeof ask>[]; row?: Partial<TaskInteraction> } = {}) => {
      const last = asks.at(-1)!;
      const title = `${current ? "Change" : "Set"} the north star: Site`;
      const subject = { kind: "north_star", businessFunctionId: ids.functionId, proposed: { statement: last.change.statement, body: "The boss wants readers who buy.\n\nGood work reads like a letter from a friend.", measures: [{ key: "readers", name: "Readers" }, { key: "replies", name: "Replies" }] }, current };
      return interaction({ kind: "approve", title, ...row, payload: { title, detail: "The team proposes the first north star of Site.\n\nThe rule says: Ask me before the lead changes the north star.", ruleId: RULE_ID, effect: { kind: "change_north_star", businessFunctionId: ids.functionId, change: last.change, agentId: last.agentId, reason: last.reason, asks }, subject } });
    };
    const routes: MockRoute[] = [
      { path: api("/me"), body: me() },
      { path: `${base}/agents`, body: { items: [agent({ id: ids.writer, slug: "editor", name: "Editor" })] } },
    ];

    it("shows a first north star once: the statement, the whole body open, the measures in a row, and the reason behind Why", async () => {
      open(proposal(), routes);
      const subject = screen.getByTestId("north-star-subject");
      const statement = within(subject).getByTestId("north-star-statement");
      expect(statement).toHaveTextContent("More readers");
      // The body is part of the north star, so the boss reads it with no click.
      const body = within(subject).getByTestId("north-star-body");
      expect(body).toHaveTextContent("The boss wants readers who buy.");
      expect(body).toHaveTextContent("Good work reads like a letter from a friend.");
      const measures = within(subject).getByRole("list", { name: "Measured by" });
      expect(within(measures).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Readers", "Replies"]);
      expect(statement.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(body.compareDocumentPosition(measures) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // No box for a north star that does not exist, and no line about a change.
      expect(screen.queryByTestId("north-star-current")).toBeNull();
      expect(screen.queryByTestId("north-star-changed")).toBeNull();
      expect(subject).not.toHaveTextContent("The team proposes");
      // The reason is closed until the boss opens it.
      expect(subject).not.toHaveTextContent("Readers matter more.");
      const why = within(subject).getByRole("button", { name: "Why" });
      expect(measures.compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(why).toHaveAttribute("aria-expanded", "false");
      await userEvent.click(why);
      expect(why).toHaveAttribute("aria-expanded", "true");
      expect(within(subject).getByTestId("north-star-reason")).toHaveTextContent("Readers matter more.");
    });

    it("leaves out the words of the server, the rule, what each answer does, the chain of the approval and the stop of the rule", async () => {
      open(proposal(), routes);
      expect(await screen.findByRole("button", { name: "Approve" })).toBeEnabled();
      const card = screen.getByRole("article");
      for (const words of ["The team proposes the first north star", "The rule says", "Why it waits for you", "What your answer does", "Sent for approval", "You approve"]) expect(card).not.toHaveTextContent(words);
      expect(screen.queryByTestId("held-rule")).toBeNull();
      expect(screen.queryByTestId("held-answer")).toBeNull();
      // The boss always confirms the north star, so the card offers no stop of the rule.
      expect(screen.queryByRole("button", { name: STOP })).toBeNull();
    });

    it("shows its title only on a narrow window when the page has the same title, and keeps the title as the name of the card", () => {
      const row = proposal();
      mockFetch(routes);
      renderWithProviders(<InteractionCard interaction={row} companyId={ids.company} pageTitle="Set the north star: Site" />, { company: company() });
      expect(screen.getByRole("article", { name: "Set the north star: Site" })).toBeInTheDocument();
      // The header of a wide page shows the whole title. The header of a narrow one cuts it, so the card keeps it there.
      expect(screen.getByRole("heading", { name: "Set the north star: Site" })).toHaveClass("lg:hidden");
    });

    it("shows its title on a page with another title", () => {
      const row = proposal();
      mockFetch(routes);
      renderWithProviders(<InteractionCard interaction={row} companyId={ids.company} pageTitle="The first week" />, { company: company() });
      expect(screen.getByRole("heading", { name: "Set the north star: Site" })).not.toHaveClass("lg:hidden");
    });

    it("shows a body with no Why for a proposal whose reason is empty, and a Why with no body for a proposal with no body", () => {
      const noReason = proposal({ asks: [ask("More readers", " ")] });
      open(noReason, routes);
      expect(screen.getByTestId("north-star-body")).toHaveTextContent("The boss wants readers who buy.");
      expect(screen.queryByRole("button", { name: "Why" })).toBeNull();
      cleanup();
      const noBody = proposal();
      (noBody.payload.subject as { proposed: { body: string | null } }).proposed.body = null;
      open(noBody, routes);
      expect(screen.queryByTestId("north-star-body")).toBeNull();
      expect(screen.getByRole("button", { name: "Why" })).toBeInTheDocument();
    });

    it("shows only the proposal that replaced an earlier one, with one line that says who changed it, and the reason behind Why", async () => {
      open(proposal({ asks: [ask("More views", "Views are the first number."), ask("More readers", "You answered that readers matter more than views.")] }), routes);
      const changed = await screen.findByTestId("north-star-changed");
      await waitFor(() => expect(changed.textContent).toBe("Editor changed this proposal."));
      expect(screen.getByTestId("north-star-statement")).toHaveTextContent("More readers");
      const card = screen.getByRole("article");
      for (const words of ["More views", "Views are the first number.", "You answered that readers matter more than views."]) expect(card).not.toHaveTextContent(words);
      await userEvent.click(screen.getByRole("button", { name: "Why" }));
      expect(screen.getByTestId("north-star-reason")).toHaveTextContent("You answered that readers matter more than views.");
    });

    it("says that the proposal changed after the note of the boss", async () => {
      open(proposal({ asks: [ask("More readers", "You put readers first.")], row: { changesRequested: 1 } }), routes);
      const changed = await screen.findByTestId("north-star-changed");
      await waitFor(() => expect(changed.textContent).toBe("Editor changed this proposal after your note."));
    });

    it("shows the north star of today with its body above the proposal of a change, and sends the proposal back with a note", async () => {
      const calls = open(proposal({ current: { statement: "More views", body: "Views of every video.", measures: [{ key: "views", name: "Views" }] } }), routes);
      const current = screen.getByTestId("north-star-current");
      expect(current).toHaveTextContent("The north star now");
      expect(current).toHaveTextContent("More views");
      // The north star of today is its statement and its body.
      expect(within(current).getByTestId("north-star-current-body")).toHaveTextContent("Views of every video.");
      expect(within(within(current).getByRole("list", { name: "Measured by" })).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Views"]);
      expect(screen.getByTestId("north-star-proposed")).toHaveTextContent("The team proposes");
      expect(current.compareDocumentPosition(screen.getByTestId("north-star-statement")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Ask for a change" }));
      await userEvent.type(screen.getByRole("textbox"), "The readers must be buyers.");
      await userEvent.click(screen.getByRole("button", { name: "Send it back" }));
      await waitFor(() => expect(calls.find((c) => c.url === verb("request-change"))?.body).toEqual({ note: "The readers must be buyers." }));
    });

    it("shows a long body of the north star of today in full, with no button to open it", () => {
      const sentences = Array.from({ length: 12 }, (_, index) => `Sentence ${index + 1} of the body of the north star of today.`);
      open(proposal({ current: { statement: "More views", body: sentences.join(" "), measures: [{ key: "views", name: "Views" }] } }), routes);
      const current = screen.getByTestId("north-star-current");
      const body = within(current).getByTestId("north-star-current-body");
      for (const sentence of sentences) expect(body).toHaveTextContent(sentence);
      expect(body.className).not.toMatch(/max-h|overflow-hidden|line-clamp/);
      expect(within(current).queryByRole("button")).toBeNull();
    });
  });

  /** Part E, Task E3b: a runtime fault with one fix. The card asks in plain words and keeps the raw error under Details. */
  it("asks to turn on the shell's network in plain words, keeps the error under Details, and turns it on", async () => {
    const effect = { kind: "turn_on_shell_network", agentId: ids.writer, agentName: "Blog Writer", taskId: ids.task1, error: "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted" };
    const title = "Blog Writer cannot run commands on this server. Turn on network access for its shell?";
    const calls = open(interaction({ kind: "approve", title, payload: { title, effect } }));
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    const details = screen.getByText("Details").closest("details")!;
    expect(details.open).toBe(false);
    expect(details).toHaveTextContent("bwrap: loopback");
    expect(screen.getByRole("article").textContent?.replace(details.textContent ?? "", "")).not.toContain("bwrap");
    expect(screen.queryByRole("button", { name: "Ask for a change" })).toBeNull();
    await userEvent.click(await screen.findByRole("button", { name: "Turn it on" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("accept"))).toBeDefined());
  });

  it("shows the runtime fix to a person who cannot change agents, with no button to turn it on", async () => {
    const effect = { kind: "turn_on_shell_network", agentId: ids.writer, agentName: "Blog Writer", taskId: ids.task1, error: "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted" };
    const title = "Blog Writer cannot run commands on this server. Turn on network access for its shell?";
    open(interaction({ kind: "approve", title, payload: { title, effect } }), [{ path: api("/me"), body: { ...me(), memberships: [{ ...me().memberships[0]!, role: "operator" }] } }]);
    expect(await screen.findByText("Only a person who can change agents can turn this on.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Turn it on" })).toBeNull();
  });

  it("keeps a plain confirmation a yes or no, with no text field", async () => {
    const calls = open(interaction({ kind: "confirmation", title: "Verify your phone", payload: { prompt: "Verify a phone number.", acceptLabel: "I verified it" } }));
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "I verified it" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("accept"))?.body).toEqual({}));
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
        payload: { prompt: "Create these tasks?", tasks: [{ clientKey: "k1", title: "Book the studio", description: "", priority: 0, assignee: null, parentClientKey: null }, { clientKey: "k2", title: "Draft the script", description: "", priority: 0, assignee: null, parentClientKey: null }] },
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

/**
 * The handoff after an answer.
 *
 * An operator answered a decision, the row vanished, and nothing told them whose move it was — the product
 * asking the question it exists to kill. The fact was already in the response all along: `delivery` is what the
 * server recorded about waking the asking agent, and it was read by nothing.
 */
/** Task 2.1: an agent shows the boss files on a request and on each choice of a question. */
describe("files on a request", () => {
  const fileId = (n: number) => `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e90${String(n).padStart(2, "0")}`;
  const media = (n: number, contentType: string, title: string) =>
    artifact({ id: fileId(n), kind: contentType.startsWith("image/") ? "image" : contentType.startsWith("video/") ? "video" : "file", title, body: null, asset: { id: fileId(n + 50), filename: title, contentType, byteSize: 2048, createdBy: null, createdAt: "2026-12-01T00:00:00.000Z", url: `/api/v1/assets/${fileId(n + 50)}/content` } });
  const routesFor = (...files: ReturnType<typeof artifact>[]): MockRoute[] => [{ path: api("/me"), body: me() }, ...files.map((file) => ({ path: api(`/companies/${ids.company}/artifacts/${file.id}`), body: file }))];

  /** The picture of a captioned file: its caption is the figcaption, so the picture itself has an empty alt. */
  const pictureOf = (caption: string) => within(screen.getByRole("article")).getByText(caption).closest("figure")!.querySelector("img")!;

  it("plays a sound, plays a video and shows a picture attached to a question, each with its caption", async () => {
    const sound = media(1, "audio/mpeg", "voice.mp3");
    const film = media(2, "video/mp4", "clip.mp4");
    const picture = media(3, "image/png", "cover.png");
    open(
      questions({ attachments: [{ artifactId: sound.id, caption: "The voice" }, { artifactId: film.id, caption: "The clip" }, { artifactId: picture.id, caption: "The cover" }] }),
      routesFor(sound, film, picture),
    );
    await screen.findByText("The cover");
    expect(pictureOf("The cover")).toHaveAttribute("src", picture.asset!.url);
    expect(pictureOf("The cover")).toHaveAttribute("alt", "");
    const card = screen.getByRole("article");
    await waitFor(() => expect(card.querySelector("audio")).toHaveAttribute("src", sound.asset!.url));
    // A player carries the caption as its name.
    expect(card.querySelector("audio")).toHaveAttribute("aria-label", "The voice");
    expect(card.querySelector("audio")).toHaveAttribute("controls");
    expect(card.querySelector("video")).toHaveAttribute("src", film.asset!.url);
    expect(card.querySelector("video")).toHaveAttribute("aria-label", "The clip");
    expect(card.querySelector("video")).toHaveAttribute("controls");
  });

  it("links a document file and shows an approve request's files", async () => {
    const pdf = media(4, "application/pdf", "brief.pdf");
    const picture = media(5, "image/png", "thumb.png");
    const plain = media(9, "image/png", "plain.png");
    open(
      interaction({ kind: "approve", title: "Post the cover", payload: { title: "Post the cover", attachments: [{ artifactId: pdf.id, caption: "" }, { artifactId: picture.id, caption: "The thumbnail" }, { artifactId: plain.id, caption: "" }] } }),
      routesFor(pdf, picture, plain),
    );
    expect(await screen.findByRole("link", { name: "brief.pdf" })).toHaveAttribute("href", pdf.asset!.url);
    await screen.findByText("The thumbnail");
    expect(pictureOf("The thumbnail")).toHaveAttribute("src", picture.asset!.url);
    // A picture with no caption is named by its title.
    expect(await screen.findByRole("img", { name: "plain.png" })).toHaveAttribute("src", plain.asset!.url);
  });

  it("says a file is gone only when the server has no such file, and says it could not load on any other error", async () => {
    const gone = fileId(10);
    const broken = fileId(11);
    open(questions({ attachments: [{ artifactId: gone, caption: "" }, { artifactId: broken, caption: "" }] }), [
      { path: api("/me"), body: me() },
      { path: api(`/companies/${ids.company}/artifacts/${gone}`), status: 404, body: { error: { code: "not_found", message: "Artifact not found" } } },
      { path: api(`/companies/${ids.company}/artifacts/${broken}`), status: 500, body: { error: { code: "internal", message: "Boom" } } },
    ]);
    expect(await screen.findByText("This file is no longer there.")).toBeInTheDocument();
    expect(await screen.findByText("This file could not be loaded. Reload the page to try again.", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getAllByText("This file is no longer there.")).toHaveLength(1);
  });

  it("puts each choice's sound above its label, outside it, and the choice still picks", async () => {
    const samples = [media(6, "audio/mpeg", "calm.mp3"), media(7, "audio/mpeg", "bright.mp3"), media(8, "audio/mpeg", "deep.mp3")];
    const calls = open(
      interaction({
        kind: "questions",
        title: "Which voice do you like?",
        payload: { questions: [{ id: "voice", prompt: "Which voice do you like?", selectionMode: "single", required: true, allowOther: true, options: samples.map((sample, index) => ({ id: `v${index}`, label: ["Calm", "Bright", "Deep"][index]!, artifactId: sample.id })) }] },
      }),
      routesFor(...samples),
    );
    await waitFor(() => expect(screen.getByRole("article").querySelectorAll("audio")).toHaveLength(3));
    const players = [...screen.getByRole("article").querySelectorAll("audio")];
    expect(players.map((player) => player.getAttribute("src"))).toEqual(samples.map((sample) => sample.asset!.url));
    // Each sample is named by its choice.
    expect(players.map((player) => player.getAttribute("aria-label"))).toEqual(["Calm", "Bright", "Deep"]);
    const calm = screen.getByRole("radio", { name: "Calm" });
    // The player comes before the label, and no label holds it, so a play does not pick the choice.
    const label = calm.closest("label")!;
    expect(label.contains(players[0]!)).toBe(false);
    expect(players[0]!.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Something else" })).toBeInTheDocument();
    await userEvent.click(calm);
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(calls.find((c) => c.url === verb("respond"))?.body).toEqual({ answers: [{ questionId: "voice", optionIds: ["v0"] }] }));
  });
});

describe("saying whose move it is after an answer", () => {
  const answered = (over: Partial<TaskInteraction> = {}) => interaction({ kind: "confirmation", ...over });

  const open = (row: TaskInteraction, response: Partial<TaskInteraction>) => {
    const calls = mockFetch([{ method: "POST", path: verb("accept"), body: () => ({ ...row, status: "accepted", ...response }) }]);
    renderWithProviders(<InteractionCard interaction={row} companyId={ids.company} />, { company: company() });
    return calls;
  };

  it("says the agent has been woken, so the operator knows it is not their move", async () => {
    open(answered(), { delivery: "pending", requestedByAgentId: ids.writer });
    await userEvent.click(await screen.findByRole("button", { name: "Delete them" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Answered. The agent has been woken and will pick this up."));
  });

  /**
   * The case that matters most, and the one that showed nothing at all before.
   *
   * The answer is recorded and nobody was woken, so no run is coming. An operator told only "answered" would
   * wait for a reply that never arrives — which is worse than an error, because it looks like success.
   */
  it("warns when the answer was recorded but nobody was woken", async () => {
    open(answered(), { delivery: "failed", requestedByAgentId: ids.writer });
    await userEvent.click(await screen.findByRole("button", { name: "Delete them" }));
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith("Answered, but nobody was woken.", {
        description: "The asking agent did not take the answer, so no run is coming. Check the agent and answer again, or wake it yourself.",
      }),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  /** Nothing to hand off claims nothing. An interaction nobody asked for has no agent to wake. */
  it("claims nothing where there was no agent to wake", async () => {
    const calls = open(answered({ requestedByAgentId: null }), { delivery: "not_applicable", requestedByAgentId: null });
    await userEvent.click(await screen.findByRole("button", { name: "Delete them" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });
});

/** What the server says a stop of the rule lets go ahead, as `GET …/rules/{id}/holding` answers it. */
const holding = (ruleId: string, over: Record<string, unknown> = {}) => ({ path: `${base}/rules/${ruleId}/holding?requestId=${ids.interaction}`, body: { ruleId, scope: "function", functionName: "Example channel", teamName: "Video production", total: 1, here: 1, elsewhere: 0, cannotUndo: [], ...over } });
const STOP = "Stop asking for this";

/** The person opens the stop, reads the confirm, and stops. */
async function confirmStop(question: string) {
  await userEvent.click(await screen.findByRole("button", { name: STOP }));
  expect(await screen.findByText(question)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Stop asking" }));
}

/**
 * "Stop asking for this" on the card of a held deliverable. One confirm says what goes ahead. The card sends no
 * approval: the server releases the request it held. The card then says the team publishes without asking. "Ask me
 * again from now on" writes the rule again and takes nothing back.
 */
describe("stop asking on a held deliverable", () => {
  const RULE_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac51";
  const FUNCTION_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac52";
  const dropped = rule({ id: RULE_ID, businessFunctionId: FUNCTION_ID, text: "Hold every article for my approval before it goes out.", setting: { publishAfterHours: 48 }, source: "entry", status: "dropped" });
  const held = (ruleId: string | null = RULE_ID) =>
    interaction({ kind: "approve", title: "Send out the article: ACME-9", payload: { title: "Send out the article: ACME-9", detail: "Send out the article waits for a person.", effect: { kind: "send_out", taskId: ids.task1 }, ...(ruleId ? { ruleId } : {}) } });

  it("stops the hold after one confirm, sends no approval, and asks again with the same rule", async () => {
    const calls = mockFetch([
      holding(RULE_ID),
      { method: "POST", path: `${base}/rules/${RULE_ID}/stop-holding`, status: 200, body: dropped },
      { method: "POST", path: `${base}/rules`, body: { ...dropped, id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac53", status: "active" } },
    ]);
    renderWithProviders(<InteractionCard interaction={held()} companyId={ids.company} />, { company: company() });
    await confirmStop("Stop asking for this in Example channel? This one goes ahead now too.");
    expect(await screen.findByText("The team publishes without asking from now on.")).toBeInTheDocument();
    expect(calls.some((c) => c.url === verb("accept"))).toBe(false);
    // The release may have sent this one out, so nothing claims to take it back.
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Ask me again from now on" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST" && c.url === `${base}/rules`)?.body).toEqual({ businessFunctionId: FUNCTION_ID, text: dropped.text, act: "send_out_deliverable", setting: { publishAfterHours: 48 }, effect: "hold", tool: null }));
    expect(await screen.findByRole("button", { name: STOP })).toBeInTheDocument();
  });

  it("keeps the stop's sentence and Ask me again when the released request reloads as accepted", async () => {
    // The server lets the request go ahead during the stop. The task can load again before the card shows the
    // sentence. Then the card is the resolved request, and it still says what the stop did.
    const calls = mockFetch([
      holding(RULE_ID),
      { method: "POST", path: `${base}/rules/${RULE_ID}/stop-holding`, status: 200, body: dropped },
      { method: "POST", path: `${base}/rules`, body: { ...dropped, id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac53", status: "active" } },
    ]);
    const { rerender } = renderWithProviders(<InteractionCard interaction={held()} companyId={ids.company} />, { company: company() });
    await confirmStop("Stop asking for this in Example channel? This one goes ahead now too.");
    rerender(<InteractionCard interaction={{ ...held(), status: "accepted", result: { note: "The rule was removed, so the request was approved." } }} companyId={ids.company} />);
    expect(await screen.findByText("The rule was removed, so the request was approved.")).toBeInTheDocument();
    // The stop answers after the card has turned into the resolved request.
    expect(await screen.findByText("The team publishes without asking from now on.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ask me again from now on" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST" && c.url === `${base}/rules`)?.body).toMatchObject({ text: dropped.text, act: "send_out_deliverable" }));
    await waitFor(() => expect(screen.queryByText("The team publishes without asking from now on.")).toBeNull());
  });

  it("keeps asking when the person keeps it, and stops nothing", async () => {
    const calls = mockFetch([holding(RULE_ID)]);
    renderWithProviders(<InteractionCard interaction={held()} companyId={ids.company} />, { company: company() });
    await userEvent.click(screen.getByRole("button", { name: STOP }));
    await userEvent.click(await screen.findByRole("button", { name: "Keep asking" }));
    expect(screen.getByRole("button", { name: STOP })).toBeInTheDocument();
    expect(calls.some((c) => c.url.endsWith("/stop-holding"))).toBe(false);
  });

  it("offers no stop on a held deliverable with no rule, or on an approval that sends nothing out", () => {
    mockFetch([]);
    const { unmount } = renderWithProviders(<InteractionCard interaction={held(null)} companyId={ids.company} />, { company: company() });
    expect(screen.queryByRole("button", { name: STOP })).toBeNull();
    unmount();
    renderWithProviders(<InteractionCard interaction={interaction({ kind: "approve", title: "Approve the hire", payload: { title: "Approve the hire", ruleId: RULE_ID } })} companyId={ids.company} />, { company: company() });
    expect(screen.queryByRole("button", { name: STOP })).toBeNull();
  });
});

/** A person cannot act on a request the page cannot read. An approval with no block would approve the unknown. */
describe("a request the page cannot read", () => {
  it("stops Approve and says why", () => {
    open(interaction({ kind: "approve", title: "Approve the page", payload: { title: "Approve the page", detail: "x".repeat(30_000), effect: { kind: "send_out", taskId: ids.task1 } } }));
    expect(screen.getByText(/cannot read this request/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
  });
});

/**
 * Every act the server holds names its rule on the card, and the person can stop the rule asking right there. A
 * retirement stands for every kind: each one reads its act from the payload.
 */
describe("the rule on every held request", () => {
  const RULE_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac61";
  const TEXT = "Ask me before an agent retires another agent.";
  const retire = interaction({
    kind: "approve",
    title: "Retire the Researcher",
    payload: {
      title: "Retire the Researcher",
      detail: `The lead wants to retire the Researcher. The rule says: ${TEXT}`,
      effect: { kind: "retire_agent", retireAgentId: ids.task2, agentId: ids.cmo, reason: "The work is done." },
      ruleId: RULE_ID,
    },
  });

  it("names the kind of rule, quotes it once, and stops it from asking", async () => {
    const calls = mockFetch([holding(RULE_ID, { cannotUndo: ["retire_agent"] }), { method: "POST", path: `${base}/rules/${RULE_ID}/stop-holding`, status: 200, body: rule({ id: RULE_ID, text: TEXT, act: "retire_agent", status: "dropped" }) }]);
    renderWithProviders(<InteractionCard interaction={retire} companyId={ids.company} />, { company: company() });
    expect(screen.getByTestId("held-rule")).toHaveTextContent(`A rule holds every retirement of an agent by an agent. It says: "${TEXT}"`);
    expect(screen.getByText("The lead wants to retire the Researcher.")).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(TEXT, "u"))).toHaveLength(1);
    await confirmStop("Stop asking for this in Example channel? This one goes ahead now too. You cannot undo a retirement of an agent.");
    expect(await screen.findByText("From now on, the team does this without asking you.")).toBeInTheDocument();
    expect(calls.some((c) => c.url === verb("accept"))).toBe(false);
  });

  it("names a hire rule on an install that a hire rule holds", () => {
    mockFetch([holding(RULE_ID)]);
    const install = interaction({
      kind: "approve",
      title: "Install Battlecards",
      payload: {
        title: "Install Battlecards",
        detail: "The lead wants to install Battlecards. The rule says: Ask me before an agent hires.",
        effect: { kind: "create_function", agentId: ids.task1, reason: "A second site.", target: "install:x:default", create: { what: "install", solutionKey: "x", pick: {} } },
        ruleId: RULE_ID,
        ruleAct: "hire_agent",
      },
    });
    renderWithProviders(<InteractionCard interaction={install} companyId={ids.company} />, { company: company() });
    expect(screen.getByTestId("held-rule")).toHaveTextContent("A rule holds every hire by an agent.");
  });

  it("says that an organization rule lets requests in other functions go ahead, and which of them nobody can undo", async () => {
    mockFetch([holding(RULE_ID, { scope: "organization", functionName: null, teamName: null, total: 3, here: 1, elsewhere: 2, cannotUndo: ["retire_agent", "cancel_task"] })]);
    renderWithProviders(<InteractionCard interaction={retire} companyId={ids.company} />, { company: company() });
    await userEvent.click(screen.getByRole("button", { name: STOP }));
    expect(await screen.findByText("Stop asking for this in every team? 3 requests go ahead now: 1 here, 2 in other functions. You cannot undo a retirement of an agent and a cancel of a task by an agent.")).toBeInTheDocument();
  });

  it("keeps the stop's words when the rule reads as dropped, and stops the rule that Ask me again wrote", async () => {
    const AGAIN_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac62";
    let status: Rule["status"] = "active";
    const calls = mockFetch([
      holding(RULE_ID),
      holding(AGAIN_ID),
      { path: `${base}/rules/${RULE_ID}/history`, body: () => ({ items: [rule({ id: RULE_ID, text: TEXT, act: "retire_agent", status })] }) },
      {
        method: "POST",
        path: `${base}/rules/${RULE_ID}/stop-holding`,
        status: 200,
        body: () => {
          status = "dropped";
          return rule({ id: RULE_ID, text: TEXT, act: "retire_agent", status: "dropped" });
        },
      },
      { method: "POST", path: `${base}/rules`, body: rule({ id: AGAIN_ID, text: TEXT, act: "retire_agent" }) },
      { method: "POST", path: `${base}/rules/${AGAIN_ID}/stop-holding`, status: 200, body: rule({ id: AGAIN_ID, text: TEXT, act: "retire_agent", status: "dropped" }) },
    ]);
    renderWithProviders(<InteractionCard interaction={retire} companyId={ids.company} />, { company: company() });
    await confirmStop("Stop asking for this in Example channel? This one goes ahead now too.");
    expect(await screen.findByText("From now on, the team does this without asking you.")).toBeInTheDocument();
    // The rules are read again after the stop. The words stay, so the person can still ask again.
    await waitFor(() => expect(calls.filter((c) => c.url === `${base}/rules/${RULE_ID}/history`).length).toBeGreaterThan(1));
    expect(screen.getByText("From now on, the team does this without asking you.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ask me again from now on" }));
    await confirmStop("Stop asking for this in Example channel? This one goes ahead now too.");
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === `${base}/rules/${AGAIN_ID}/stop-holding`)).toBe(true));
  });

  it("offers no stop once the rule is gone", async () => {
    mockFetch([{ path: `${base}/rules/${RULE_ID}/history`, body: { items: [rule({ id: RULE_ID, text: TEXT, act: "retire_agent", status: "dropped" })] } }]);
    renderWithProviders(<InteractionCard interaction={retire} companyId={ids.company} />, { company: company() });
    await waitFor(() => expect(screen.queryByRole("button", { name: STOP })).toBeNull());
  });
});

/**
 * Part E3: a hold the person approved 5 times in a row with no change shows its offers on the card, with the same
 * answers as the rules screen and Waiting on you.
 */
describe("the offer on the card of a trusted hold", () => {
  const RULE_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac71";
  const TEXT = "Hold every article for my approval before it goes out.";
  const held = interaction({ kind: "approve", title: "Send out the article: ACME-9", payload: { title: "Send out the article: ACME-9", detail: "Send out the article waits for a person.", effect: { kind: "send_out", taskId: ids.task1 }, ruleId: RULE_ID } });
  const trusted = rule({ id: RULE_ID, text: TEXT, cleanInARow: 5, offers: [{ kind: "sample", setting: { sampleOneIn: 5 } }, { kind: "stop" }] });

  it("counts the approvals and offers to stop asking or to hold a sample", async () => {
    const calls = mockFetch([
      { path: `${base}/rules/${RULE_ID}/history`, body: { items: [trusted] } },
      { method: "PATCH", path: `${base}/rules/${RULE_ID}`, body: { ...trusted, setting: { sampleOneIn: 5 }, offers: [{ kind: "stop" }] } },
    ]);
    renderWithProviders(<InteractionCard interaction={held} companyId={ids.company} />, { company: company() });
    const offer = await screen.findByTestId("rule-offer");
    expect(offer).toHaveTextContent("Approved 5 in a row with no change.");
    expect(screen.getByRole("button", { name: STOP })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Hold one in 5" }));
    expect(screen.getByRole("group", { name: "Hold one in 5? Then 4 in 5 go out without your approval." })).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Hold one in 5" })[0]!);
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ setting: { sampleOneIn: 5 } }));
    expect(calls.some((c) => c.url === verb("accept"))).toBe(false);
  });

  it("stops the rule from the offer with the same confirm, and can ask again", async () => {
    mockFetch([
      { path: `${base}/rules/${RULE_ID}/history`, body: { items: [trusted] } },
      holding(RULE_ID),
      { method: "POST", path: `${base}/rules/${RULE_ID}/stop-holding`, status: 200, body: { ...trusted, status: "dropped" } },
    ]);
    renderWithProviders(<InteractionCard interaction={held} companyId={ids.company} />, { company: company() });
    await screen.findByTestId("rule-offer");
    await confirmStop("Stop asking for this in Example channel? This one goes ahead now too.");
    expect(await screen.findByText("The team publishes without asking from now on.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask me again from now on" })).toBeInTheDocument();
  });
});

it("keeps a goal decision in Inbox concise when the thread already shows its terms", async () => {
  const ask = {agentId:ids.writer,change:null,reason:"Reach more readers."};
  const row = interaction({kind:"approve", title:"Readers", payload:{title:"Readers",detail:"Reach 200 readers.",
    effect:{kind:"set_goal",businessFunctionId:ids.functionId,goalId:ids.task1,...ask,asks:[ask]}}});
  mockFetch([{path:api("/me"),body:me()}]);
  renderWithProviders(<InteractionCard interaction={row} companyId={ids.company} threadMode="details" />, {company:company()});
  expect(await screen.findByText("Approval makes this the team’s active target.")).toBeVisible();
  expect(screen.queryByText("Sent for approval")).toBeNull();
  expect(screen.queryByText("What your answer does")).toBeNull();
});
