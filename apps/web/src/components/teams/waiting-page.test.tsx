import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { approvalDetail, approvalId, businessFunction, caseFunction, functionIds, invoice, invoiceType, outputTaskId, queuedCase, queuedInvoice, teamIds, teamRoutes, waitingGroup, waitingItem, withTrait } from "@/components/teams/test-fixtures";
import { WaitingPage } from "./waiting-page";

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [{ path: api("/me"), body: me() }, ...teamRoutes(extra)];

const decision = waitingItem({
  case: queuedCase({
    tasks: [],
    id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f91",
    identifier: "MEDA-428",
    title: "Which function takes the 2 November slot?",
    businessFunctionId: functionIds.sre,
    deliverableTypeId: null,
    asks: { verb: "decide", options: [{ key: "devrel", label: "Give the slot to DevRel", detail: "" }] },
  }),
  chain: [],
});

/** A second invoice, which its customer has held since 26 October 2026. The older one is read first. */
const young = queuedInvoice({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f38",
  identifier: "CASH-115",
  title: "Invoice 2042 to Harbourline Safety",
  enteredStageAt: "2026-10-26T09:00:00.000Z",
  waitingOn: "Harbourline Safety accounts payable",
  waitingSince: "2026-10-26T09:00:00.000Z",
});

/** An invoice type that leaves the company, so a work item of it is a deliverable and only the trait decides the screen. */
const reviewedInvoiceType = { ...invoiceType(), isDeliverable: true };

describe("WaitingPage", () => {
  it("holds deliverables and decisions in one queue, each with its approval chain", async () => {
    mockFetch(
      routes({
        groups: [waitingGroup(), waitingGroup({ businessFunctionId: functionIds.sre, businessFunctionName: "Keep the site up", businessFunctionSlug: "keep-the-site-up", teamId: teamIds.video, items: [decision] })],
      }),
    );
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const cards = await screen.findAllByTestId("waiting-card");
    expect(cards).toHaveLength(2);
    expect(within(cards[0]!).getByTestId("approval-chain")).toHaveTextContent("Reviewer signed off");
    expect(within(cards[1]!).getByText("Decide")).toBeInTheDocument();
    // D6: a decision has no chain, and a card that said so told the person nothing they could act on.
    expect(within(cards[1]!).queryByTestId("approval-chain")).toBeNull();
    expect(within(cards[1]!).queryByText("Nobody has sent this for approval.")).toBeNull();
  });

  it("shows the opening of a text deliverable in the card, once", async () => {
    const card = waitingItem({ case: queuedCase({ tasks: [], description: "# Mem0 battlecard\n\nMem0 calls itself drop-in memory. Read on 2026-10-30." }) });
    mockFetch(routes({ artifacts: [], groups: [waitingGroup({ items: [card] })] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const shown = await screen.findByTestId("waiting-card");
    expect(within(shown).getAllByText(/drop-in memory/)).toHaveLength(1);
    expect(within(shown).queryByText("Nothing is attached yet.")).toBeNull();
  });

  it("opens a deliverable in the review screen and a decision on its task", async () => {
    mockFetch(routes({ groups: [waitingGroup({ items: [waitingItem(), decision] })] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const cards = await screen.findAllByTestId("waiting-card");
    expect(within(cards[0]!).getByRole("link", { name: /Ford/ })).toHaveAttribute("href", "/c/acme/review/MEDA-387");
    expect(within(cards[1]!).getByRole("link", { name: /2 November/ })).toHaveAttribute("href", "/c/acme/tasks/MEDA-428");
  });

  /** D13: the whole card is the link. The title alone was a small target on a card that looked pressable. */
  it("makes the whole card the link", async () => {
    mockFetch(routes({ groups: [waitingGroup({ items: [waitingItem(), decision] })] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const cards = await screen.findAllByTestId("waiting-card");
    expect(cards[1]).toHaveClass("relative");
    expect(within(cards[1]!).getByRole("link", { name: /2 November/ })).toHaveClass("after:absolute", "after:inset-0");
  });

  it("filters by business function", async () => {
    mockFetch(
      routes({
        groups: [waitingGroup(), waitingGroup({ businessFunctionId: functionIds.sre, businessFunctionName: "Keep the site up", businessFunctionSlug: "keep-the-site-up", teamId: teamIds.video, items: [decision] })],
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    expect(await screen.findAllByTestId("waiting-card")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: /Keep the site up/ }));
    expect(screen.getAllByTestId("waiting-card")).toHaveLength(1);
    expect(screen.getByText(/2 November/)).toBeInTheDocument();
  });

  /** The group of a function that waits on somebody outside. Two invoices, the younger one first. */
  const invoices = (fn = caseFunction()) =>
    routes({
      functions: [fn],
      tasks: [invoice()],
      groups: [
        waitingGroup({
          businessFunctionId: functionIds.invoices,
          businessFunctionName: fn.name,
          businessFunctionSlug: fn.slug,
          teamId: teamIds.video,
          items: [waitingItem({ case: young, chain: [] }), waitingItem({ case: queuedInvoice(), chain: [] })],
        }),
      ],
    });

  /** Decision 3: an invoice waiting on a customer is not a work item this team is late on. The row says who has it. */
  it("names who the work waits on, and since when", async () => {
    mockFetch(invoices(withTrait(caseFunction(), "manyInstances", false)));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const cards = await screen.findAllByTestId("waiting-card");
    expect(within(cards[0]!).getByTestId("waits-on")).toHaveTextContent("Waits on Trellis Foods accounts payable");
  });

  it("names nobody for a function that waits on nobody outside", async () => {
    mockFetch(invoices(withTrait(withTrait(caseFunction(), "manyInstances", false), "waitsOutside", false)));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    expect(await screen.findAllByTestId("waiting-card")).toHaveLength(2);
    expect(screen.queryByTestId("waits-on")).toBeNull();
  });

  it("puts the longest wait first for a function that waits outside", async () => {
    mockFetch(invoices());
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const rows = await screen.findAllByTestId("work-row");
    expect(within(rows[0]!).getByText("CASH-114")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("CASH-115")).toBeInTheDocument();
  });

  /** Decision 4: hundreds, all alike, are one row each. */
  it("renders the queue as a table for a function with hundreds of alike work items, and as cards without it", async () => {
    mockFetch(invoices());
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    expect(await screen.findByTestId("work-table")).toBeInTheDocument();
    expect(screen.queryByTestId("waiting-card")).toBeNull();
    expect(screen.getByText("Trellis Foods accounts payable")).toBeInTheDocument();
    expect(screen.getByText("Harbourline Safety accounts payable")).toBeInTheDocument();
  });

  it("keeps the cards for a function with one work item at a time", async () => {
    mockFetch(invoices(withTrait(caseFunction(), "manyInstances", false)));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    expect(await screen.findAllByTestId("waiting-card")).toHaveLength(2);
    expect(screen.queryByTestId("work-table")).toBeNull();
  });

  /** Decision 2: a function that reviews no output has no review screen, so its rows open the work item. */
  it("opens a work item of a function that reviews no output on its own page", async () => {
    mockFetch(invoices(withTrait(caseFunction(), "manyInstances", false)));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const cards = await screen.findAllByTestId("waiting-card");
    expect(within(cards[0]!).getByRole("link", { name: /Invoice 2041/ })).toHaveAttribute("href", "/c/acme/tasks/CASH-114");
  });

  /** The same work item under a function that reviews its output, which is the only difference. */
  it("opens a work item of a function that reviews its output in the review screen", async () => {
    const reviewed = businessFunction({ id: functionIds.invoices, name: "Collect what we are owed", slug: "collect-what-we-are-owed", deliverableTypes: [reviewedInvoiceType] });
    mockFetch(
      routes({
        functions: [reviewed],
        tasks: [invoice()],
        groups: [waitingGroup({ businessFunctionId: functionIds.invoices, businessFunctionName: reviewed.name, businessFunctionSlug: reviewed.slug, teamId: teamIds.video, items: [waitingItem({ case: queuedInvoice(), chain: [] })] })],
      }),
    );
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const card = await screen.findByTestId("waiting-card");
    expect(within(card).getByRole("link", { name: /Invoice 2041/ })).toHaveAttribute("href", "/c/acme/review/CASH-114");
  });

  /** A question an agent asked counts as much as a work item with an ask, and it opens on the task that holds it. */
  it("shows a question an agent asked, with the agent's face, and opens the task that holds it", async () => {
    mockFetch(
      routes({
        groups: [
          waitingGroup({
            items: [],
            questions: [
              {
                id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9f01",
                kind: "questions",
                title: "The channel registry is empty. 5 answers start the pipeline.",
                taskId: outputTaskId,
                taskIdentifier: "ACME-12",
                taskTitle: "Daily start",
                agentId: ids.cmo,
                agentName: "Producer",
                caseId: null,
                since: "2026-10-30T03:08:00.000Z",
                verb: "answer",
                businessFunctionId: null,
                ageSeconds: 0,
              },
            ],
          }),
        ],
      }),
    );
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const card = await screen.findByTestId("waiting-question");
    expect(within(card).getByText("The channel registry is empty. 5 answers start the pipeline.")).toBeInTheDocument();
    expect(within(card).getByRole("img", { name: "Producer" })).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "On ACME-12, Daily start" })).toHaveAttribute("href", "/c/acme/tasks/ACME-12");
    expect(screen.getByRole("heading", { name: "1 thing waits on you" })).toBeInTheDocument();
    // P15: a note to the developer is not shown to the person.
    expect(screen.queryByText(/Named approvers are later work/)).toBeNull();
  });

  /** P3: a blocked agent wrote 20 lines of raw text, and the card grew three times taller than its neighbours. */
  it("clamps a question's title to three lines and renders it as Markdown", async () => {
    const long = "I cannot go on.\n\n- **The list** is empty.\n- The login fails.\n\n" + "More detail. ".repeat(80);
    mockFetch(
      routes({
        groups: [
          waitingGroup({
            items: [],
            questions: [
              { id: outputTaskId, kind: "questions", title: long, taskId: outputTaskId, taskIdentifier: "ACME-12", taskTitle: "Read the pages", agentId: ids.writer, agentName: "Wren Ito", verb: "answer", businessFunctionId: null, ageSeconds: 0, caseId: null, since: "2026-10-30T03:08:00.000Z" },
            ],
          }),
        ],
      }),
    );
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const card = await screen.findByTestId("waiting-question");
    const title = within(card).getByTestId("question-title");
    expect(title).toHaveClass("line-clamp-3", "min-w-0", "break-words");
    expect(within(title).getByTestId("markdown")).toHaveTextContent("The list");
    expect(within(card).getByRole("link", { name: /Read the pages/ })).toHaveAttribute("href", "/c/acme/tasks/ACME-12");
  });

  /** Task 3.15: a request to answer says Answer. A block that needs the person is one. */
  it("calls a request to answer Answer", async () => {
    mockFetch(
      routes({
        groups: [
          waitingGroup({
            items: [],
            questions: [
              {
                id: outputTaskId,
                kind: "questions",
                title: "I cannot read the pages without the list",
                taskId: outputTaskId,
                taskIdentifier: "ACME-12",
                taskTitle: "Read the pages",
                agentId: ids.writer,
                agentName: "Wren Ito",
                caseId: null,
                since: "2026-10-30T03:08:00.000Z",
                verb: "answer",
                businessFunctionId: null,
                ageSeconds: 0,
              },
            ],
          }),
        ],
      }),
    );
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const card = await screen.findByTestId("waiting-question");
    expect(within(card).getByText("Answer")).toBeInTheDocument();
  });

  /** Task 2.5: the lead proposes a rule from the setup answers. The person decides it in the team's Rules block. */
  it("shows a proposed rule with its text and the agent's reason, and links it to the team's rules", async () => {
    mockFetch(
      routes({
        groups: [
          waitingGroup({
            items: [],
            rules: [
              {
                id: "01a19270-0000-7000-8000-0000000000a1",
                kind: "rule",
                text: "Never name a customer in a card.",
                reason: "The person said so in the setup answers.",
                agentId: ids.writer,
                agentName: "Wren Ito",
                teamSlug: "video-production",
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
    expect(within(card).getByRole("link", { name: /Accept or remove it/ })).toHaveAttribute("href", "/c/acme/teams/video-production#rules");
    expect(screen.getByText("1 thing waits on you")).toBeInTheDocument();
  });

  /** Task 3.15: a request to approve sits on its task. The card opens the task and says Approve. */
  it("opens a request to approve on its task, and asks the person to approve", async () => {
    const approvalId = "01a19270-0000-7000-8000-000000000001";
    mockFetch(
      routes({
        groups: [
          waitingGroup({
            items: [],
            questions: [
              {
                id: approvalId,
                kind: "approve",
                title: "Publish Zep battlecard",
                taskId: outputTaskId,
                taskIdentifier: "ACME-12",
                taskTitle: "Write the first card",
                agentId: ids.writer,
                agentName: "Wren Ito",
                caseId: null,
                since: "2026-10-30T03:08:00.000Z",
                verb: "approve",
                businessFunctionId: null,
                ageSeconds: 0,
              },
            ],
          }),
        ],
      }),
    );
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const card = await screen.findByTestId("waiting-question");
    expect(within(card).getByText("Approve")).toBeInTheDocument();
    expect(within(card).getByRole("link")).toHaveAttribute("href", "/c/acme/tasks/ACME-12");
  });

  /** The mock's "Approve all 12 of yours": every pending step the person holds, decided in order, after one confirmation. */
  it("approves every deliverable that waits on the person, after a confirmation that names the count", async () => {
    const second = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f43";
    const gates: Array<() => void> = [];
    const another = waitingItem({
      case: queuedCase({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f36", identifier: "MEDA-389" }),
      chain: [{ approvalId: second, title: "You approve", status: "pending", decidedBy: null, decidedAt: null, createdAt: "2026-10-28T09:00:00.000Z" }],
    });
    const calls = mockFetch([
      // Each read answers the approval the URL names, so the decision that follows posts to the same id.
      { path: new RegExp(`/approvals/(${approvalId}|${second})$`), body: (_: unknown, url: string) => approvalDetail({ id: url.slice(url.lastIndexOf("/") + 1) }) },
      // Each approve waits on a gate the test opens by hand, so the confirm button is read between the two.
      { method: "POST", path: /\/approvals\/[^/]+\/approve$/, body: () => new Promise((resolve) => gates.push(() => resolve(approvalDetail()))) },
      ...routes({ groups: [waitingGroup({ items: [waitingItem(), another, decision] })] }),
    ]);
    const user = userEvent.setup();
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Approve all 2 of yours" }));
    expect(screen.getByText("Each one goes out as its agent reviewer signed it off. You can ask for a change on any of them first.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve 2" }));
    // The confirm button counts up while the loop runs, so a person sees how far it got.
    await waitFor(() => expect(gates).toHaveLength(1));
    gates[0]!();
    await screen.findByRole("button", { name: "Approving 1 of 2" });
    await waitFor(() => expect(gates).toHaveLength(2));
    gates[1]!();
    await waitFor(() => expect(calls.filter((call) => call.method === "POST" && /\/approvals\/[^/]+\/approve$/.test(call.url))).toHaveLength(2));
    expect(calls.filter((call) => call.method === "POST").map((call) => call.url)).toEqual([api(`/companies/${ids.company}/approvals/${approvalId}/approve`), api(`/companies/${ids.company}/approvals/${second}/approve`)]);
  });

  it("offers no approve-all button when nothing waits on the person's approval", async () => {
    mockFetch(routes({ groups: [waitingGroup({ items: [decision] })] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    expect(await screen.findByTestId("waiting-card")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Approve all/ })).toBeNull();
  });

  it("reads the whole company when no team is named", async () => {
    mockFetch(routes());
    renderWithProviders(<WaitingPage />, { company: company() });
    expect(await screen.findByRole("heading", { name: "1 thing waits on you" })).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(api(`/companies/${ids.company}/waiting`), expect.anything());
  });
});
