import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Approval } from "@hindsight-os/shared";
import { api, chiefState, comment, ids, orgProposalApproval, planStream, planSubject, projectPlanApproval } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { TeamBoard } from "./team-board";

const base = api(`/companies/${ids.company}`);
const proposal = orgProposalApproval();

function routes(): MockRoute[] {
  return [
    { method: "POST", path: `${base}/approvals/${proposal.id}/approve`, body: orgProposalApproval({ status: "approved" }) },
    { method: "POST", path: `${base}/approvals/${proposal.id}/reject`, body: orgProposalApproval({ status: "rejected" }) },
    { method: "POST", path: `${base}/chief/messages`, body: (sent: unknown) => comment({ body: (sent as { body: string }).body }) },
  ];
}

const renderBoard = (onActed?: () => void, approval: Approval = proposal) => renderWithProviders(<TeamBoard approval={approval} companyId={ids.company} keyResults={chiefState().draftGoal!.keyResults} onActed={onActed} />);
const hires = () => within(screen.getByRole("list", { name: "Hires" })).getAllByRole("listitem");
const posts = (calls: { method: string }[]) => calls.filter((call) => call.method === "POST");

describe("TeamBoard", () => {
  // jsdom has no canvas: the portraits draw nothing here, and must cope with a context of null.
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = jest.fn(() => null) as unknown as HTMLCanvasElement["getContext"];
  });

  it("shows the proposal as one approval: the budget, each hire with a drawn face, title, lead mark, Hired badge, mission and the key result it owns by name, and the count on the board", () => {
    mockFetch(routes());
    renderBoard();
    const board = screen.getByTestId("team-board");
    expect(board).toHaveTextContent("Team proposal");
    expect(board).toHaveTextContent("one approval");
    expect(screen.getByRole("heading", { name: "A team of 4 for the agreed objective" })).toBeInTheDocument();
    expect(board).toHaveTextContent("$500.00/month");
    const cards = hires();
    expect(cards).toHaveLength(4);
    expect(cards[0]).toHaveTextContent("Mara Quinn");
    expect(cards[0]).toHaveTextContent("Head of Content");
    expect(cards[0]).toHaveTextContent("Lead");
    expect(within(cards[0]!).getByTestId("portrait")).toHaveStyle({ width: "64px", height: "64px" });
    expect(within(cards[0]!).getByTestId("hire-mark")).toHaveTextContent("Hired");
    expect(cards[0]).toHaveTextContent("Owns the publishing calendar and the voice of every video.");
    expect(cards[0]).toHaveTextContent("Owns Returning viewers per video");
    expect(cards[1]).toHaveTextContent("Owns Average watch-through");
    expect(cards[1]).not.toHaveTextContent("Lead");
    expect(cards[2]).not.toHaveTextContent("Owns");
    expect(board).toHaveTextContent("4 people on the board.");
    expect(within(cards[0]!).getByRole("button", { name: "Bench" })).toBeInTheDocument();
  });

  /**
   * React may duplicate or drop children that share a key. A custom team is free to reuse a `roleKey` — the
   * Chief proposed two hires both keyed `researcher` — and the board keyed its rows off that alone, so the
   * console filled with warnings and a row could vanish.
   */
  it("renders every hire when two of them share a roleKey", () => {
    mockFetch(routes());
    const base = proposal.subject as Extract<typeof proposal.subject, { kind: "org_proposal" }>;
    const twins = base.hires.map((hire, index) => ({ ...hire, roleKey: index < 2 ? "researcher" : hire.roleKey }));
    renderWithProviders(<TeamBoard approval={orgProposalApproval({ subject: { ...base, hires: twins } })} companyId={ids.company} />);
    expect(hires()).toHaveLength(4);
    expect(hires().map((card) => within(card).getByTestId("hire-mark").textContent)).toEqual(["Hired", "Hired", "Hired", "Hired"]);
  });

  it("says no budget when none is set and falls back to 'Owns a key result' without the draft's key results", () => {
    mockFetch(routes());
    const subject = { ...proposal.subject, budgetCents: 0 } as typeof proposal.subject;
    renderWithProviders(<TeamBoard approval={orgProposalApproval({ subject })} companyId={ids.company} />);
    expect(screen.getByTestId("team-board")).not.toHaveTextContent("budget"); // nothing unset is shown
    expect(hires()[0]).toHaveTextContent("Owns a key result");
  });

  it("Bench dims the card and flips to Un-bench; the count follows", async () => {
    mockFetch(routes());
    renderBoard();
    const cards = hires();
    await userEvent.click(within(cards[1]!).getByRole("button", { name: "Bench" }));
    expect(cards[1]).toHaveAttribute("data-benched", "true");
    expect(within(cards[1]!).getByTestId("hire-mark")).toHaveTextContent("Benched");
    expect(within(cards[1]!).getByRole("button", { name: "Un-bench" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("team-board")).toHaveTextContent("3 people on the board. 1 benched");
    await userEvent.click(within(cards[1]!).getByRole("button", { name: "Un-bench" }));
    expect(cards[1]).toHaveAttribute("data-benched", "false");
    expect(within(cards[1]!).getByTestId("hire-mark")).toHaveTextContent("Hired");
    expect(screen.getByTestId("team-board")).toHaveTextContent("4 people on the board.");
  });

  it("approving with nobody benched approves the proposal and tells the desk", async () => {
    const calls = mockFetch(routes());
    const onActed = jest.fn();
    renderBoard(onActed);
    await userEvent.click(screen.getByRole("button", { name: "Approve the team" }));
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(posts(calls)[0]).toMatchObject({ url: `${base}/approvals/${proposal.id}/approve`, body: { decisionNote: "" } });
    await waitFor(() => expect(onActed).toHaveBeenCalledTimes(1));
  });

  /**
   * The round-trip the side-by-side of 2026-10-26 found. Benching used to send the Chief a sentence asking her to
   * re-plan, so a Boss who wanted two of four waited another proposal for a team he had already chosen.
   */
  it("bench then approve hires only the two left on the board, and the button says so", async () => {
    const calls = mockFetch(routes());
    renderBoard();
    const cards = hires();
    await userEvent.click(within(cards[1]!).getByRole("button", { name: "Bench" }));
    await userEvent.click(within(cards[2]!).getByRole("button", { name: "Bench" }));
    const button = screen.getByRole("button", { name: "Hire the 2 on the board" });
    expect(screen.getByTestId("team-board")).toHaveTextContent("2 benched: approving starts without them.");
    await userEvent.click(button);
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(posts(calls)[0]).toMatchObject({ url: `${base}/approvals/${proposal.id}/approve`, body: { decisionNote: "", approvedHires: ["Mara Quinn", "Sam Okafor"] } });
    expect(calls.some((call) => call.url.endsWith("/chief/messages"))).toBe(false);
    // Theo Park owned a number and is off the board: the cost is named rather than left to be discovered.
    expect(screen.getByTestId("team-orphaned")).toHaveTextContent("Theo Park owned a number. Leave them off and that number has no owner.");
  });

  /**
   * D2: a project has no key results, so the board says the one thing it hands over. An initiative hands over
   * nothing: its key results are how we will know, and the agreed tree above the board already says them.
   */
  it("a project plan says what we hand over, above the hires", () => {
    mockFetch(routes());
    renderWithProviders(<TeamBoard approval={projectPlanApproval()} companyId={ids.company} />);
    const board = screen.getByTestId("team-board");
    const handOver = within(board).getByTestId("team-deliverable");
    expect(handOver).toHaveTextContent("What we hand over");
    expect(handOver).toHaveTextContent("A battlecard for each of the three named competitors");
    expect(handOver.compareDocumentPosition(screen.getByRole("list", { name: "Hires" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(hires()).toHaveLength(2);
    expect(board).not.toHaveTextContent("Owns");
  });

  /**
   * D3: the card the Boss approves from says how the work gets done. It used to say who, and nothing else, so a
   * board of four numbers sat over a plan with no stated way of reaching any of them.
   */
  it("lists the pieces of work with the number each one moves", () => {
    mockFetch(routes());
    renderBoard();
    const plan = screen.getByTestId("team-plan");
    expect(plan).toHaveTextContent("How we will deliver it");
    const rows = within(plan).getAllByTestId("team-stream");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Move returning viewers");
    expect(rows[0]).toHaveTextContent("Hands over The week-one work that moves returning viewers");
    expect(rows[0]).toHaveTextContent("Moves Returning viewers per video");
    expect(rows[0]).toHaveTextContent("Led by Mara Quinn");
    expect(rows[0]).toHaveTextContent("As soon as we can");
    // The repeating one says how often, in the words the server wrote.
    expect(rows[1]).toHaveTextContent("Read returning viewers");
    expect(rows[1]).toHaveTextContent("Repeats: Every Monday at 09:00");
    // No identifier reaches the page.
    expect(within(plan).queryByText(/019a0f6e/)).toBeNull();
  });

  it("says the day the world fixed, and marks a piece of work that is a test", () => {
    mockFetch(routes());
    renderBoard(undefined, orgProposalApproval({ subject: { ...planSubject(), workstreams: [{ ...planStream(), byDate: "2027-04-01", testsAssumption: "Weekly posting is what returns a viewer." }] } }));
    const row = within(screen.getByTestId("team-plan")).getByTestId("team-stream");
    expect(row).toHaveTextContent("By Apr 1, 2027");
    expect(row).toHaveTextContent("A test");
    expect(row).toHaveTextContent("Weekly posting is what returns a viewer.");
  });

  it("falls back when the live tree no longer carries the number, and when a cadence has no words", () => {
    mockFetch(routes());
    renderBoard(undefined, orgProposalApproval({ subject: { ...planSubject(), workstreams: [{ ...planStream(), movesKeyResultId: ids.keyResult3, kind: "routine", cadence: { kind: "interval", everyMinutes: 10080 }, cadenceDescribes: null }] } }));
    const row = within(screen.getByTestId("team-plan")).getByTestId("team-stream");
    expect(row).toHaveTextContent("Moves one of the numbers");
    expect(row).toHaveTextContent("Repeats on a set cadence");
    expect(row).not.toHaveTextContent("undefined");
    expect(row).not.toHaveTextContent("null");
  });

  it("leaves the section out of a plan written before the layer existed", () => {
    mockFetch(routes());
    renderBoard(undefined, orgProposalApproval({ subject: { ...planSubject(), workstreams: undefined } }));
    expect(screen.queryByTestId("team-plan")).toBeNull();
    // The hires are still there, so an old plan reads exactly as it did.
    expect(hires()).toHaveLength(4);
  });

  it("an initiative's board says nothing about a deliverable", () => {
    mockFetch(routes());
    renderBoard();
    expect(screen.queryByTestId("team-deliverable")).toBeNull();
  });

  it("Decline opens a one-line reason and passes it as the decision note; Keep looking closes it", async () => {
    const calls = mockFetch(routes());
    renderBoard();
    await userEvent.click(screen.getByRole("button", { name: "Decline, tell her why" }));
    const reason = screen.getByRole("textbox", { name: "Why not?" });
    expect(screen.getByRole("button", { name: "Decline" })).toBeDisabled();
    await userEvent.type(reason, "Too many people for a first month");
    await userEvent.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(posts(calls)[0]).toMatchObject({ url: `${base}/approvals/${proposal.id}/reject`, body: { decisionNote: "Too many people for a first month" } });

    await userEvent.click(screen.getByRole("button", { name: "Keep looking" }));
    expect(screen.queryByRole("textbox", { name: "Why not?" })).toBeNull();
    expect(screen.getByRole("button", { name: "Approve the team" })).toBeInTheDocument();
  });
});

