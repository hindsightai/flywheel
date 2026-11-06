import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, interaction, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import type { TaskListItem } from "@hindsight-os/shared";
import { approvalId, deliverable, functionIds, outputTaskId, teamIds, teamRoutes, waitingGroup, waitingQuestion } from "@/components/teams/test-fixtures";
import { WaitingPage } from "./waiting-page";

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

  /** Spec 2026-11-03, section 4: the person decides on the work product, so the item names it first. */
  it("names the work product first, then the request, then its type, its stage, the agent and the wait", async () => {
    const held: TaskListItem = { ...deliverable({ status: "in_review", completedAt: null }), workProduct: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01", title: "Ford Model T in 60 seconds", typeLabel: "Short video", stageId: null, stageName: "Working" }, waitsOnPerson: true };
    mockFetch(routes({ tasks: [held], groups: [waitingGroup(), sreGroup()] }));
    renderWithProviders(<WaitingPage />, { company: company() });
    const rows = await screen.findAllByTestId("waiting-card");
    const approve = rows.find((row) => row.dataset.verb === "approve")!;
    expect(within(approve).getByRole("heading", { level: 3 })).toHaveTextContent("Ford Model T in 60 seconds");
    expect(within(approve).getByTestId("question-title")).toHaveTextContent("Send out the Ford video");
    const line = within(approve).getByTestId("waiting-work-product");
    expect(within(line).getByTestId("type-chip")).toHaveTextContent("Short video");
    expect(line).toHaveTextContent(/in Working · \S.* · Waiting /);
    // The card opens the work product page, where the deliverable and the decision bar are at the top.
    expect(within(approve).getByRole("link", { name: "Ford Model T in 60 seconds" })).toHaveAttribute("href", "/c/acme/work/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a01");
    // A request on a task with no work product stays as it was: the task's title, its function and its identifier.
    const answer = rows.find((row) => row.dataset.verb === "answer")!;
    expect(within(answer).getByRole("link", { name: "Which function takes the 2 November slot?" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-428");
    expect(within(answer).queryByTestId("waiting-work-product")).toBeNull();
    expect(within(answer).getByText(/MEDA-428/)).toBeInTheDocument();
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
    expect(within(answer).getByRole("link", { name: "Which function takes the 2 November slot?" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-428");
    expect(within(answer).getByText(/Keep the site up/)).toBeInTheDocument();
    expect(within(answer).getByText(/^Waiting /)).toBeInTheDocument();
    expect(within(approve).getByTestId("waiting-verb")).toHaveTextContent("Approve");
    expect(within(approve).getByRole("link", { name: "Ford's $5 day came with home inspectors" })).toBeInTheDocument();
    expect(within(approve).getByText(/Generated Genius AI/)).toBeInTheDocument();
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

  /** Every request sits on its task. The row opens the task, where the request is at the top. */
  it("opens every request on its task", async () => {
    mockFetch(routes({ groups: [waitingGroup(), sreGroup()] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    expect(await screen.findByRole("link", { name: "Ford's $5 day came with home inspectors" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-387");
    expect(screen.getByRole("link", { name: "Which function takes the 2 November slot?" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-428");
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
    expect(within(row).getByText("The channel registry is empty. 5 answers start the pipeline.")).toBeInTheDocument();
    expect(within(row).getByRole("img", { name: "Producer" })).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "Daily start" })).toHaveAttribute("href", "/c/acme/tasks/ACME-12");
  });

  /** P3: a blocked agent wrote 20 lines of raw text, and the row grew three times taller than its neighbours. */
  it("clamps a request's words to three lines and renders them as Markdown", async () => {
    const long = "I cannot go on.\n\n- **The list** is empty.\n- The login fails.\n\n" + "More detail. ".repeat(80);
    mockFetch(routes({ groups: [waitingGroup({ questions: [waitingQuestion({ title: long, taskIdentifier: "ACME-12", taskTitle: "Read the pages" })] })] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const row = await screen.findByTestId("waiting-card");
    const title = within(row).getByTestId("question-title");
    expect(title).toHaveClass("line-clamp-3", "min-w-0", "break-words");
    expect(within(title).getByTestId("markdown")).toHaveTextContent("The list");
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
    expect(within(card).getByRole("link", { name: /Accept or remove it/ })).toHaveAttribute("href", "/c/acme/teams/video-production/settings#rules");
    expect(within(screen.getByRole("region", { name: "To answer" })).getByTestId("waiting-rule")).toBe(card);
    expect(screen.getByText("1 thing waits on you")).toBeInTheDocument();
  });

  /** A person approves work on a preview by opening the finished page, so one click for all leaves it out. */
  it("leaves a request on a preview out of Approve all", async () => {
    const preview = waitingQuestion({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f43", kind: "approve", opensPreview: true, taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f36", taskIdentifier: "MEDA-389", taskTitle: "A page" });
    mockFetch(routes({ groups: [waitingGroup({ questions: [waitingGroup().questions[0]!, preview] })] }));
    renderWithProviders(<WaitingPage />, { company: company() });
    expect(await screen.findByRole("button", { name: "Approve all 1" })).toBeInTheDocument();
  });

  it("offers no Approve all when each request is on a preview", async () => {
    const preview = waitingQuestion({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f43", kind: "approve", opensPreview: true, taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f36", taskIdentifier: "MEDA-389", taskTitle: "A page" });
    mockFetch(routes({ groups: [waitingGroup({ questions: [preview] })] }));
    renderWithProviders(<WaitingPage />, { company: company() });
    expect(await screen.findByText("A page")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Approve all/ })).toBeNull();
  });

  /** The mock's "Approve all 12": every request to approve, accepted in order, after one confirmation. */
  it("approves every request to approve, after a confirmation that names the count", async () => {
    const second = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f43";
    const gates: Array<() => void> = [];
    const another = waitingQuestion({ id: second, kind: "approve", taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f36", taskIdentifier: "MEDA-389", taskTitle: "Carnegie gave away libraries" });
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
