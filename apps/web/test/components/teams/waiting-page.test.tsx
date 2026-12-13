import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, interaction, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import type { TaskListItem } from "@hindsight-os/shared";
import { approvalId, deliverable, functionIds, outputTaskId, rule, teamIds, teamRoutes, waitingGroup, waitingQuestion } from "@/components/teams/test-fixtures";
import { WaitingPage } from "../../../src/components/teams/waiting-page";

const fordRequestTitle = waitingGroup().questions[0]!.title;

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [{ path: api("/me"), body: me() }, ...teamRoutes(extra)];

/** A choice between two functions, which asks the person to answer. */
const slotQuestion = waitingQuestion({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f91",
  kind: "questions",
  title: "DevRel asks for the 2 November slot on your profile",
  taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f92",
  taskIdentifier: "MEDA-428",
  taskTitle: "Which function takes the 2 November slot?",
  businessFunctionId: functionIds.sre,
});

const sreGroup = (questions = [slotQuestion]) =>
  waitingGroup({ businessFunctionId: functionIds.sre, businessFunctionName: "Keep the site up", businessFunctionSlug: "keep-the-site-up", teamId: teamIds.video, questions });

describe("WaitingPage", () => {
  it("is called Waiting on you", async () => {
    mockFetch(routes());
    renderWithProviders(<WaitingPage />, { company: company() });
    expect(await screen.findByRole("heading", { name: "1 thing waits on you" })).toBeInTheDocument();
    expect(screen.getAllByText("Waiting on you").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Waiting on a person/)).toBeNull();
  });

  /** The e2e flow caught it: a request on a task in no team was counted in the rail, and the page said nothing waits. */
  it("lists a request on a task in no team on the organization's page", async () => {
    const loose = waitingGroup({ businessFunctionId: null, businessFunctionName: null, businessFunctionSlug: null, teamId: null });
    mockFetch(routes({ groups: [loose] }));
    const { unmount } = renderWithProviders(<WaitingPage />, { company: company() });
    expect(await screen.findByRole("heading", { name: "1 thing waits on you" })).toBeInTheDocument();
    expect(screen.getAllByTestId("waiting-card")).toHaveLength(1);
    unmount();
  });

  /** Issue 6: a wait with no team and no function belongs to every team, so each team's list shows it. */
  it("lists a request in no team and no function on a team's page", async () => {
    const loose = waitingGroup({ businessFunctionId: null, businessFunctionName: null, businessFunctionSlug: null, teamId: null });
    mockFetch(routes({ groups: [loose] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    expect(await screen.findByRole("heading", { name: "1 thing waits on you" })).toBeInTheDocument();
    expect(screen.getAllByTestId("waiting-card")).toHaveLength(1);
  });

  /** The Video Production team of 2026-11-18: the Producer waited on a sign-in, and this page said nothing waits. */
  it("lists a sign-in an agent asked for, counts it, and opens its row on Connectors", async () => {
    const signIn = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01", kind: "sign_in" as const, account: "YouTube channel @example", purpose: "The team uploads to the channel.", seenInBrowser: null, agentId: ids.cmo, agentName: "Producer", since: "2026-11-18T20:08:17.617Z" };
    mockFetch(routes({ groups: [waitingGroup({ questions: [], signIns: [signIn] })] }));
    renderWithProviders(<WaitingPage />, { company: company() });
    expect(await screen.findByRole("heading", { name: "1 thing waits on you" })).toBeInTheDocument();
    const row = screen.getByTestId("waiting-sign-in");
    expect(within(row).getByRole("link", { name: "Sign in to YouTube channel @example" })).toHaveAttribute("href", `/c/${company().slug}/inbox?view=browser&item=access_request:${signIn.id}`);
    expect(row).toHaveTextContent("The team uploads to the channel.");
    expect(row).toHaveTextContent("Sign in or decline on Connectors");
    expect(row).not.toHaveTextContent("What the agent saw");
  });

  it("shows what the agent saw in the browser on a sign-in that the agent asked for after a look", async () => {
    const seen = "I opened studio.youtube.com with the saved login Google. The page showed the channel @other.";
    const signIn = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01", kind: "sign_in" as const, account: "YouTube channel @example", purpose: "The team uploads to the channel.", seenInBrowser: seen, agentId: ids.cmo, agentName: "Producer", since: "2026-11-18T20:08:17.617Z" };
    mockFetch(routes({ groups: [waitingGroup({ questions: [], signIns: [signIn] })] }));
    renderWithProviders(<WaitingPage />, { company: company() });
    expect(await screen.findByTestId("waiting-sign-in")).toHaveTextContent(`What the agent saw in the browser with the saved login: ${seen}`);
  });

  /** A person came here to act. The row leads with what they must do. The work product and its stage follow. */
  it("leads with the request's title, then the work product, then its type, its stage, the agent and the wait", async () => {
    const held: TaskListItem = { ...deliverable({ status: "in_review", completedAt: null }), workProduct: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01", title: "Ford Model T in 60 seconds", typeLabel: "Short video", stageId: null, stageName: "Working" }, waitsOnPerson: true, goal: null };
    mockFetch(routes({ tasks: [held], groups: [waitingGroup(), sreGroup()] }));
    renderWithProviders(<WaitingPage />, { company: company() });
    const rows = await screen.findAllByTestId("waiting-card");
    const approve = rows.find((row) => row.dataset.verb === "approve")!;
    expect(within(approve).getByRole("heading", { level: 3 })).toHaveTextContent(fordRequestTitle);
    expect(within(approve).getByTestId("waiting-task")).toHaveTextContent("Ford Model T in 60 seconds");
    const line = within(approve).getByTestId("waiting-work-product");
    expect(within(line).getByTestId("type-chip")).toHaveTextContent("Short video");
    expect(line).toHaveTextContent(/in Working · \S.* · Waiting /);
    // A request on a task with no work product names its task, its function and its identifier.
    const answer = rows.find((row) => row.dataset.verb === "answer")!;
    expect(within(answer).getByRole("heading", { level: 3 })).toHaveTextContent("DevRel asks for the 2 November slot on your profile");
    expect(within(answer).getByTestId("waiting-task")).toHaveTextContent("Which function takes the 2 November slot?");
    expect(within(answer).queryByTestId("waiting-work-product")).toBeNull();
    expect(within(answer).getByText(/MEDA-428/)).toBeInTheDocument();
  });

  /** WORKPR-46: a held tool call reads from its payload. The task's name repeated the old title, so the row shows the agent's reason. */
  it("names a held tool call by who wants what, with the agent's reason as the second line", async () => {
    const question = waitingQuestion({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f95", kind: "approve", reads: "action", title: "Approve Composio remote workbench for Marketing team", taskIdentifier: "WORKPR-46", taskTitle: "Approve Composio remote workbench for Marketing team", agentId: null, agentName: "Editor", held: { kind: "tool_call" as const, agentId: null, connectionName: "Composio", tool: "Composio remote workbench", riskLevel: "destructive" as const, runsCode: true, reason: "Compare pages by clicks and read the window with the routine's exact page filter.", ruleAct: "delete_outside" as const, ruleText: "Ask me before you delete or overwrite anything outside Hindsight OS.", remembers: false } });
    mockFetch(routes({ groups: [waitingGroup({ questions: [question] })] }));
    renderWithProviders(<WaitingPage />, { company: company() });
    const row = await screen.findByTestId("waiting-card");
    expect(within(row).getByRole("heading", { level: 3 })).toHaveTextContent("Editor wants to run code in Composio");
    expect(within(row).getByTestId("waiting-task")).toHaveTextContent("Compare pages by clicks and read the window with the routine's exact page filter.");
    expect(row).not.toHaveTextContent("Approve Composio remote workbench");
  });

  /** UX spec section 5.4: each row carries one request, with the verb Approve or Answer, the task, the function and the age. */
  it("lists each request as a row with its verb, its task, its function and its age", async () => {
    mockFetch(routes({ groups: [waitingGroup(), sreGroup()] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const rows = await screen.findAllByTestId("waiting-card");
    expect(rows).toHaveLength(2);
    const answer = rows.find((row) => row.dataset.verb === "answer")!;
    const approve = rows.find((row) => row.dataset.verb === "approve")!;
    expect(within(answer).getByTestId("waiting-verb")).toHaveTextContent("Answer");
    expect(within(answer).getByRole("link", { name: "DevRel asks for the 2 November slot on your profile" })).toHaveAttribute("href", "/c/acme/inbox?view=required&item=question:019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f91");
    expect(within(answer).getByText(/Keep the site up/)).toBeInTheDocument();
    expect(within(answer).getByText(/^Waiting /)).toBeInTheDocument();
    expect(within(approve).getByTestId("waiting-verb")).toHaveTextContent("Approve");
    expect(within(approve).getByRole("link", { name: fordRequestTitle })).toBeInTheDocument();
    expect(within(approve).getByText(/Example channel/)).toBeInTheDocument();
  });

  /** The mock puts the requests to answer first, then the requests to approve. */
  it("puts the requests to answer before the requests to approve", async () => {
    mockFetch(routes({ groups: [waitingGroup(), sreGroup()] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const toAnswer = await screen.findByRole("region", { name: "To answer" });
    const toApprove = screen.getByRole("region", { name: "To approve" });
    expect(toAnswer.compareDocumentPosition(toApprove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(toAnswer).getByText("Which function takes the 2 November slot?")).toBeInTheDocument();
    expect(within(toApprove).getByText("Ford's $5 day came with home inspectors")).toBeInTheDocument();
    expect(screen.getByText("1 asks you to approve. 1 asks you to answer.")).toBeInTheDocument();
  });

  /** A person who clicks to review lands on the thing to review. Each kind of request opens the place that decides it. */
  describe("where a row goes, and what it says it does", () => {
    const documentId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f71";
    const row = async (overrides: Parameters<typeof waitingQuestion>[0]) => {
      mockFetch(routes({ groups: [waitingGroup({ questions: [waitingQuestion({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f72", taskIdentifier: "MYORGA-3", title: "The request", ...overrides })] })] }));
      renderWithProviders(<WaitingPage />, { company: company() });
      return within(await screen.findByTestId("waiting-card"));
    };
    const cases: [string, Parameters<typeof waitingQuestion>[0], string][] = [
      ["a plan opens its task with the plan expanded", { kind: "approve", reads: "plan", documentId, readFirst: true }, "Read the plan"],
      ["a document opens its task with the document expanded", { kind: "approve", reads: "document", documentId }, "Read the document"],
      ["a deliverable opens the review page", { kind: "approve", reads: "deliverable" }, "Review the deliverable"],
      ["a hire opens its task", { kind: "approve", reads: "hire", readFirst: true }, "Review the hire"],
      ["a question opens its task", { kind: "questions" }, "Answer"],
      ["a confirmation opens its task", { kind: "confirmation" }, "Answer"],
    ];
    it.each(cases)("%s", async (_name, overrides, action) => {
      const card = await row(overrides);
      expect(card.getByRole("link", { name: "The request" })).toHaveAttribute("href", "/c/acme/inbox?view=required&item=question:019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f72");
      expect(card.getByTestId("waiting-action")).toHaveTextContent(action);
    });
  });

  /** D13: the whole row is the link. The title alone was a small target on a row that looked pressable. */
  it("makes the whole row the link", async () => {
    mockFetch(routes({ groups: [sreGroup()] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const row = await screen.findByTestId("waiting-card");
    expect(row).toHaveClass("relative");
    expect(within(row).getByRole("link")).toHaveClass("after:absolute", "after:inset-0");
  });

  it("filters by business function", async () => {
    mockFetch(routes({ groups: [waitingGroup(), sreGroup()] }));
    const user = userEvent.setup();
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    expect(await screen.findAllByTestId("waiting-card")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: /Keep the site up/ }));
    expect(screen.getAllByTestId("waiting-card")).toHaveLength(1);
    expect(screen.getByText(/2 November slot\?/)).toBeInTheDocument();
  });

  it("shows the agent who asked, with its face", async () => {
    mockFetch(routes({ groups: [waitingGroup({ questions: [waitingQuestion({ taskId: outputTaskId, taskIdentifier: "ACME-12", taskTitle: "Daily start", title: "The channel registry is empty. 5 answers start the pipeline.", agentId: ids.cmo, agentName: "Producer" })] })] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const row = await screen.findByTestId("waiting-card");
    expect(within(row).getByText("Daily start")).toBeInTheDocument();
    expect(within(row).getByRole("img", { name: "Producer" })).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "The channel registry is empty. 5 answers start the pipeline." })).toHaveAttribute("href", "/c/acme/inbox?view=required&item=question:019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b71");
  });

  /** P3: a blocked agent wrote 20 lines of raw text, and the row grew three times taller than its neighbours. */
  it("leads with the first line of a long request, with no Markdown marks, clamped to two lines", async () => {
    const long = "**I cannot go on.**\n\n- **The list** is empty.\n- The login fails.\n\n" + "More detail. ".repeat(80);
    mockFetch(routes({ groups: [waitingGroup({ questions: [waitingQuestion({ title: long, taskIdentifier: "ACME-12", taskTitle: "Read the pages" })] })] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const row = await screen.findByTestId("waiting-card");
    const heading = within(row).getByRole("heading", { level: 3 });
    expect(heading).toHaveClass("line-clamp-2", "min-w-0", "break-words");
    expect(heading).toHaveTextContent(/^I cannot go on\.$/);
  });

  /** Task 2.5: the lead proposes a rule from the setup answers. The person decides it in the team's Rules block. */
  it("shows a proposed rule with its text and the agent's reason, and links it to the team's rules", async () => {
    mockFetch(
      routes({
        groups: [
          waitingGroup({
            questions: [],
            rules: [
              {
                id: "01a19270-0000-7000-8000-0000000000a1",
                kind: "rule",
                text: "Never name a customer in a card.",
                reason: "The person said so in the setup answers.",
                agentId: ids.writer,
                agentName: "Wren Ito",
                businessFunctionId: null,
                teamSlug: "video-production",
                cleanInARow: 0,
                offers: [],
                since: "2026-10-31T03:08:00.000Z",
              },
            ],
          }),
        ],
      }),
    );
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const card = await screen.findByTestId("waiting-rule");
    expect(within(card).getByText("Never name a customer in a card.")).toBeInTheDocument();
    expect(within(card).getByText("The person said so in the setup answers.")).toBeInTheDocument();
    expect(within(card).getByText("Proposed rule")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /Accept or remove it/ })).toHaveAttribute("href", "/c/acme/inbox?view=required&item=rule:01a19270-0000-7000-8000-0000000000a1");
    expect(within(screen.getByRole("region", { name: "To answer" })).getByTestId("waiting-rule")).toBe(card);
    expect(screen.getByText("1 thing waits on you")).toBeInTheDocument();
  });

  /** Part E3: a hold the person trusts offers to ask less, here as on the rules screen and the card. */
  it("shows the offer of a trusted hold, with its count and the same answers, and links to the rule's row", async () => {
    const RULE = "01a19270-0000-7000-8000-0000000000b1";
    const calls = mockFetch([
      { path: api(`/companies/${ids.company}/rules/${RULE}/holding`), body: { ruleId: RULE, scope: "function", functionName: "Shorts", teamName: "Video production", total: 0, here: null, elsewhere: null, cannotUndo: [] } },
      { method: "POST", path: api(`/companies/${ids.company}/rules/${RULE}/stop-holding`), status: 200, body: rule({ id: RULE, status: "dropped" }) },
      ...routes({
        groups: [
          waitingGroup({
            questions: [],
            rules: [{ id: RULE, kind: "rule", text: "Hold every video for my approval before it goes out.", reason: null, agentId: null, agentName: null, businessFunctionId: functionIds.shorts, teamSlug: "video-production", cleanInARow: 5, offers: [{ kind: "sample", setting: { sampleOneIn: 5 } }, { kind: "stop" }], since: "2026-10-31T03:08:00.000Z" }],
          }),
        ],
      }),
    ]);
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const card = await screen.findByTestId("waiting-offer");
    expect(within(card).getByText("Hold every video for my approval before it goes out.")).toBeInTheDocument();
    expect(within(card).getByTestId("rule-offer")).toHaveTextContent("Approved 5 in a row with no change.");
    expect(within(card).getByRole("link", { name: "See the rule" })).toHaveAttribute("href", "/c/acme/inbox?view=required&item=rule:01a19270-0000-7000-8000-0000000000b1");
    expect(within(card).getByRole("button", { name: "Hold one in 5" })).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Stop asking for this" }));
    const ask = await within(card).findByRole("group", { name: "Stop asking for this in Shorts? Nothing waits on this rule now." });
    await userEvent.click(within(ask).getByRole("button", { name: "Stop asking" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/rules/${RULE}/stop-holding`))).toBe(true));
  });

  /** A plan hires a team, so a person reads it first. */
  it("leaves a plan out of Approve all, and draws no button when nothing else waits", async () => {
    const plan = waitingQuestion({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f43", kind: "approve", readFirst: true, reads: "plan", documentId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f71", title: "Accept the plan of SEO content", taskIdentifier: "MYORGA-3", taskTitle: "Write the plan" });
    mockFetch(routes({ groups: [waitingGroup({ questions: [plan] })] }));
    renderWithProviders(<WaitingPage />, { company: company() });
    expect(await screen.findByRole("link", { name: "Accept the plan of SEO content" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Approve all/ })).toBeNull();
  });

  /** The mock's "Approve all 12": every request to approve, accepted in order, after one confirmation. */
  it("approves every request to approve, after a confirmation that names the count", async () => {
    const second = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f43";
    const gates: Array<() => void> = [];
    const requestAttemptId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f64";
    const another = waitingQuestion({ id: second, requestAttemptId, kind: "approve", taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f36", taskIdentifier: "MEDA-389", taskTitle: "Carnegie gave away libraries" });
    const calls = mockFetch([
      // Each accept waits on a gate the test opens by hand, so the confirm button is read between the two.
      { method: "POST", path: /\/interactions\/[^/]+\/accept$/, body: () => new Promise((resolve) => gates.push(() => resolve(interaction({ kind: "approve", status: "accepted" })))) },
      ...routes({ groups: [waitingGroup({ questions: [waitingGroup().questions[0]!, another, slotQuestion] })] }),
    ]);
    const user = userEvent.setup();
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Approve all 2" }));
    expect(screen.getByText("Each request runs its act at once. To ask for a change first, open the task.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve 2" }));
    // The confirm button counts up while the loop runs, so a person sees how far it got.
    await waitFor(() => expect(gates).toHaveLength(1));
    gates[0]!();
    await screen.findByRole("button", { name: "Approving 1 of 2" });
    await waitFor(() => expect(gates).toHaveLength(2));
    gates[1]!();
    await waitFor(() => expect(calls.filter((call) => call.method === "POST")).toHaveLength(2));
    expect(calls.find(call => call.url.endsWith(`/interactions/${second}/accept`))?.body).toEqual({ shownAttemptId: requestAttemptId });
    expect(calls.filter((call) => call.method === "POST").map((call) => call.url)).toEqual([api(`/companies/${ids.company}/interactions/${approvalId}/accept`), api(`/companies/${ids.company}/interactions/${second}/accept`)]);
  });

  it("offers no approve-all button when nothing asks the person to approve", async () => {
    mockFetch(routes({ groups: [sreGroup()] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    expect(await screen.findByTestId("waiting-card")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Approve all/ })).toBeNull();
  });

  it("reads the whole organization when no team is named", async () => {
    mockFetch(routes());
    renderWithProviders(<WaitingPage />, { company: company() });
    expect(await screen.findByRole("heading", { name: "1 thing waits on you" })).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(api(`/companies/${ids.company}/waiting`), expect.anything());
  });
});
