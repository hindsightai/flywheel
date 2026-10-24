import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { KeyResult } from "@hindsight-os/shared";
import { agent, api, assumption, chiefState, comment, draftTreeNumbers, draftTreeRoutes, finding, goalDetail, ids, keyResult } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { OkrTreeBoard } from "./okr-tree-board";

const base = api(`/companies/${ids.company}`);

function routes(extra: MockRoute[] = []): MockRoute[] {
  return [
    ...extra,
    { method: "PATCH", path: new RegExp(`${base}/key-results/[^/]+$`), body: (sent: unknown) => keyResult(sent as Partial<KeyResult>) },
    { method: "POST", path: `${base}/chief/messages`, body: (sent: unknown) => comment({ body: (sent as { body: string }).body }) },
    { method: "POST", path: `${base}/chief/agree`, body: { stage: "team_pending" } },
    { path: `${base}/agents`, body: { items: [agent({ id: ids.cmo, name: "Mara Quinn" })] } },
    ...draftTreeRoutes(),
  ];
}

/** One leaf's numbers, replacing the fixture's: the route table is searched in order, so this wins. */
const numbersOn = (goalId: string, items: KeyResult[]): MockRoute => ({ path: api(`/companies/${ids.company}/goals/${goalId}/key-results`), body: { items } });

/** The drafted root with a digit-free objective, as the Chief's rule wants it, and her decision in its description. */
const draft = () => ({ ...chiefState().draftGoal!, title: "Become the channel runners come back to" });

const renderBoard = (props: Partial<React.ComponentProps<typeof OkrTreeBoard>> = {}) =>
  renderWithProviders(<OkrTreeBoard goal={draft()} agreed={false} companyId={ids.company} findings={[finding()]} assumptions={[assumption()]} {...props} />);

describe("OkrTreeBoard", () => {
  it("names the objective in the Boss's words as a draft, with what Chief did with them and why, and no digit flag", async () => {
    mockFetch(routes());
    renderBoard();
    const board = screen.getByTestId("okr-board");
    expect(board).toHaveTextContent("Objective and key results");
    expect(board).toHaveTextContent("draft");
    expect(board).toHaveAttribute("data-agreed", "false");
    expect(screen.getByRole("heading", { name: "Become the channel runners come back to" })).toBeInTheDocument();
    expect(screen.getByTestId("okr-decision")).toHaveTextContent("clarified");
    expect(screen.getByTestId("okr-decision-note")).toHaveTextContent("You said a channel runners come back to; I read that as subscribers who watch more than one video.");
    expect(screen.queryByTestId("okr-digit-flag")).toBeNull();
    // Never an offer of alternatives, and never a way to shrink the objective from here.
    expect(screen.queryByRole("button", { name: /smaller|change the objective/i })).toBeNull();
    await screen.findByText("Earn a place in the Partner Programme");
  });

  it("indents the road under the objective: each sub-objective with the reason it is on the tree, one of them a level deeper", async () => {
    mockFetch(routes());
    renderBoard();
    const nodes = await screen.findAllByTestId("okr-sub-objective");
    expect(nodes.map((node) => node.getAttribute("data-depth"))).toEqual(["0", "0", "1"]);
    expect(nodes[0]).toHaveTextContent("Earn a place in the Partner Programme");
    expect(nodes[0]).toHaveTextContent("The channel cannot pay for itself until the platform lets it");
    expect(nodes[1]).toHaveTextContent("Publish every week without fail");
    expect(nodes[2]).toHaveTextContent("Keep a week of videos in hand");
    // The deeper one is inside its parent, not beside it.
    expect(nodes[1]!.contains(nodes[2]!)).toBe(true);
    expect(screen.getByRole("list", { name: "The road to it" })).toBeInTheDocument();
  });

  it("puts the numbers under the leaves they belong to, each with what it is for, and says nothing about an owner", async () => {
    mockFetch(routes());
    renderBoard();
    const gate = within(await screen.findByRole("list", { name: "Key results for Earn a place in the Partner Programme" })).getAllByRole("listitem");
    expect(gate).toHaveLength(2);
    expect(gate[0]).toHaveTextContent("Returning viewers per video");
    expect(gate[0]).toHaveTextContent("0 → 500 by Dec 31, 2026");
    expect(within(gate[0]!).getByTestId("okr-kind")).toHaveTextContent("gate");
    expect(gate[1]).toHaveTextContent("0% → 55% by Dec 31, 2026");
    expect(within(gate[1]!).getByTestId("okr-kind")).toHaveTextContent("leading");
    expect(gate[0]).not.toHaveTextContent(/owner/i);
    // The number a level deeper hangs off its own leaf, not off the root.
    const deeper = within(screen.getByRole("list", { name: "Key results for Keep a week of videos in hand" })).getAllByRole("listitem");
    expect(deeper[0]).toHaveTextContent("Videos published");
    expect(deeper[0]).toHaveTextContent("0/wk → 2/wk");
  });

  it("the basis is a chip that says what kind of thing the target rests on, and reveals the statement on hover and on expand", async () => {
    mockFetch(routes());
    renderBoard();
    const chips = await screen.findAllByTestId("okr-basis");
    expect(chips.map((chip) => chip.getAttribute("data-basis"))).toEqual(["finding", "assumption", "boss"]);
    expect(chips[0]).toHaveTextContent("fact");
    expect(chips[1]).toHaveTextContent("assumption");
    expect(chips[2]).toHaveTextContent("you said");
    // On hover: the statement is the chip's own tooltip, so a mouse never has to click to read it.
    expect(chips[0]!.querySelector("summary")).toHaveAttribute("title", finding().statement);
    expect(chips[1]!.querySelector("summary")).toHaveAttribute("title", assumption().statement);
    // On expand: the fact itself, in the words it was recorded in; the Boss's basis is the Boss's own sentence.
    expect(chips[0]).not.toHaveAttribute("open");
    await userEvent.click(chips[0]!.querySelector("summary")!);
    expect(chips[0]).toHaveAttribute("open");
    expect(within(chips[0]!).getByTestId("okr-basis-statement")).toHaveTextContent(finding().statement);
    expect(within(chips[2]!).getByTestId("okr-basis-statement")).toHaveTextContent("You said six hours a week");
  });

  it("marks a number nobody is reading, and one whose fact has been replaced, and marks no other", async () => {
    mockFetch(routes());
    renderBoard();
    const deeper = within(await screen.findByRole("list", { name: "Key results for Keep a week of videos in hand" })).getAllByRole("listitem");
    expect(within(deeper[0]!).getByTestId("okr-unmeasured")).toHaveTextContent("unmeasured");
    expect(within(deeper[0]!).getByTestId("okr-stale")).toHaveTextContent("stale");
    expect(screen.getAllByTestId("okr-unmeasured")).toHaveLength(1);
    expect(screen.getAllByTestId("okr-stale")).toHaveLength(1);
  });

  it("flags a digit in the objective while the draft is open, and not once agreed", async () => {
    mockFetch(routes());
    const goal = goalDetail({ title: "Reach 1,000 subscribers", keyResults: [] });
    const { unmount } = renderBoard({ goal });
    expect(screen.getByTestId("okr-digit-flag")).toHaveTextContent("That reads like a key result. A number belongs below, where someone can own it.");
    unmount();
    renderBoard({ goal, agreed: true });
    expect(screen.queryByTestId("okr-digit-flag")).toBeNull();
    await waitFor(() => expect(screen.getAllByTestId("okr-key-result").length).toBeGreaterThan(0));
  });

  it("the stepper patches the right key result by a power-of-ten step down and up, and by five for a percentage", async () => {
    const calls = mockFetch(routes());
    renderBoard();
    await userEvent.click(await screen.findByRole("button", { name: "Lower the target for Returning viewers per video" }));
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(1));
    expect(calls.find((call) => call.method === "PATCH")).toMatchObject({ url: `${base}/key-results/${ids.keyResult1}`, body: { target: 490 } });

    await userEvent.click(screen.getByRole("button", { name: "Raise the target for Average watch-through" }));
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(2));
    expect(calls.filter((call) => call.method === "PATCH")[1]).toMatchObject({ url: `${base}/key-results/${ids.keyResult2}`, body: { target: 60 } });
  });

  it("offers no menu while the draft is open: the stepper on each number, one confirmation, and nothing else", async () => {
    mockFetch(routes());
    renderBoard();
    await screen.findAllByTestId("okr-key-result");
    const board = screen.getByTestId("okr-board");
    expect(screen.queryByRole("button", { name: "Make it smaller" })).toBeNull();
    expect(screen.getByText("Tell Chief what to change, in your words, and she redrafts.")).toBeInTheDocument();
    expect(screen.queryByText(/owner/i)).toBeNull();
    // Three numbers: two stepper buttons each, plus "That's right, Chief".
    expect(within(board).getAllByRole("button")).toHaveLength(7);
  });

  it("That's right, Chief agrees the OKR and tells the desk", async () => {
    const calls = mockFetch(routes());
    const onActed = jest.fn();
    renderBoard({ onActed });
    await userEvent.click(screen.getByRole("button", { name: "That's right, Chief" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === `${base}/chief/agree`)).toBe(true));
    await waitFor(() => expect(onActed).toHaveBeenCalledTimes(1));
    expect(calls.some((call) => call.url === `${base}/chief/messages`)).toBe(false);
  });

  it("once agreed: no stepper, no confirmation, no flag, and the owners by name from the company's agents", async () => {
    const owned = draftTreeNumbers()[ids.childGoal]!.map((kr, index) => (index === 0 ? { ...kr, owner: { kind: "agent" as const, id: ids.cmo } } : kr));
    mockFetch(routes([numbersOn(ids.childGoal, owned)]));
    renderBoard({ agreed: true });
    const board = screen.getByTestId("okr-board");
    expect(board).toHaveAttribute("data-agreed", "true");
    expect(board).toHaveTextContent("agreed");
    const rows = within(await screen.findByRole("list", { name: "Key results for Earn a place in the Partner Programme" })).getAllByRole("listitem");
    await waitFor(() => expect(rows[0]).toHaveTextContent("owner: Mara Quinn"));
    expect(rows[1]).not.toHaveTextContent(/owner|owned/i);
    expect(screen.queryByRole("button", { name: /target/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "That's right, Chief" })).toBeNull();
    expect(screen.queryByTestId("okr-digit-flag")).toBeNull();
  });

  it("compact, while she composes the team: the objective, the road and the numbers; no bases, no owners, no controls", async () => {
    const owned = draftTreeNumbers()[ids.childGoal]!.map((kr, index) => (index === 0 ? { ...kr, owner: { kind: "agent" as const, id: ids.cmo } } : kr));
    mockFetch(routes([numbersOn(ids.childGoal, owned)]));
    renderBoard({ agreed: true, compact: true });
    const board = screen.getByTestId("okr-board");
    expect(board).toHaveAttribute("data-compact", "true");
    await screen.findAllByTestId("okr-key-result");
    expect(board).toHaveTextContent("Earn a place in the Partner Programme");
    expect(board).toHaveTextContent("0 → 500 by Dec 31, 2026");
    expect(screen.queryAllByTestId("okr-basis")).toHaveLength(0);
    expect(board).not.toHaveTextContent(/owner|owned/);
    expect(within(board).queryAllByRole("button")).toHaveLength(0);
  });
});
