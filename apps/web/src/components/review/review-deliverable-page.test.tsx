import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { approvalDetail, approvalId, assetId, businessFunction, deliverable, deliverableCaseId, functionIds, stop, teamRoutes, waitingGroup, waitingItem, withTrait } from "@/components/teams/test-fixtures";
import { ReviewDeliverablePage } from "./review-deliverable-page";

const at = "2026-10-28T09:00:00.000Z";

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [
  { path: api("/me"), body: me() },
  { path: api(`/companies/${ids.company}/cases/${deliverableCaseId}`), body: deliverable({ status: "open", resolvedAt: null }) },
  { path: api(`/companies/${ids.company}/cases/${deliverableCaseId}/events`), body: { items: [{ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fa1", kind: "note", data: { body: "The closing line names 1913 on screen." }, actor: null, createdAt: at }] } },
  { path: api(`/companies/${ids.company}/approvals/detail/${approvalId}`), body: approvalDetail() },
  { path: api(`/companies/${ids.company}/approvals/${approvalId}`), body: approvalDetail() },
  { path: api(`/companies/${ids.company}/approvals?status=pending`), body: { items: [] } },
  { method: "POST" as const, path: api(`/companies/${ids.company}/approvals/${approvalId}/approve`), body: approvalDetail() },
  { method: "POST" as const, path: api(`/companies/${ids.company}/approvals/${approvalId}/request-revision`), body: approvalDetail() },
  ...teamRoutes({ groups: [waitingGroup({ items: [waitingItem({ case: deliverable({ status: "open", resolvedAt: null }) })] })], ...extra }),
];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}) => {
  const calls = mockFetch(routes(extra));
  renderWithProviders(<ReviewDeliverablePage caseId={deliverableCaseId} />, { company: company() });
  return calls;
};

describe("ReviewDeliverablePage", () => {
  it("makes the deliverable the object on the screen: the video plays and can seek", async () => {
    render();
    const player = await screen.findByTestId("deliverable-video");
    expect(player).toHaveAttribute("src", `/api/v1/assets/${assetId}/content`);
    // The server answers a Range request, so the player asks for the metadata and seeks from there.
    expect(player).toHaveAttribute("preload", "metadata");
  });

  it("shows the work item's own text when the deliverable is text and has no file", async () => {
    const card = deliverable({ status: "open", resolvedAt: null, tasks: [], description: "# Mem0 battlecard\n\nMem0 calls itself drop-in memory. Read on 2026-10-30." });
    mockFetch([
      ...routes({ artifacts: [], cases: [card], groups: [waitingGroup({ items: [waitingItem({ case: card })] })] }).filter((r) => r.path !== api(`/companies/${ids.company}/cases/${deliverableCaseId}`)),
      { path: api(`/companies/${ids.company}/cases/${deliverableCaseId}`), body: card },
    ]);
    renderWithProviders(<ReviewDeliverablePage caseId={deliverableCaseId} />, { company: company() });
    const text = await screen.findByTestId("deliverable-text");
    expect(within(text).getByText(/drop-in memory/)).toBeInTheDocument();
    expect(screen.queryByText(/has no file to play/)).toBeNull();
  });

  it("says what it is, who signed it off, what changed, which slot it takes and the numbers it moves", async () => {
    render();
    expect(await screen.findByText("Short video, made by the Generated Genius AI function.")).toBeInTheDocument();
    // Twice on purpose: named under "Who signed it off", and again as the first link of the chain.
    expect(screen.getAllByText("Reviewer signed off")).toHaveLength(2);
    expect(screen.getByText("The closing line names 1913 on screen.")).toBeInTheDocument();
    expect(screen.getByText("2 slots a day: 08:00, 18:00")).toBeInTheDocument();
    expect(await screen.findByText("Video views, Average percent watched, Engaged views")).toBeInTheDocument();
  });

  it("keeps the link to the work behind it at the bottom, small", async () => {
    render();
    expect(await screen.findByRole("link", { name: "ACME-12" })).toHaveAttribute("href", "/c/acme/tasks/ACME-12");
    expect(screen.getByRole("link", { name: "MEDA-387" })).toHaveAttribute("href", `/c/acme/cases/${deliverableCaseId}`);
  });

  it("approves, and the button names the act that completes the type", async () => {
    const calls = render();
    const user = userEvent.setup();
    const button = await screen.findByRole("button", { name: "Approve and publish" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/approve"))).toBe(true));
  });

  it("asks for a change, and sends the note with it", async () => {
    const calls = render();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Ask for a change" }));
    await user.type(screen.getByRole("textbox", { name: "What to change" }), "Cut beat 6.");
    const send = screen.getByRole("button", { name: "Send it back" });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/request-revision"))).toBe(true));
    const sent = calls.find((call) => call.url.endsWith("/request-revision"));
    expect(sent?.body).toEqual({ decisionNote: "Cut beat 6." });
  });

  /**
   * Decision 2: a function that reviews no output has no review screen.
   *
   * The work item and its file are the same as in every test above. Only the trait changes, and the screen
   * sends the person to the work item rather than drawing a player and two buttons.
   */
  it("has no review screen for a function that reviews no output", async () => {
    render({ functions: [withTrait(businessFunction(), "reviewableOutput", false)] });
    expect(await screen.findByText("Nothing here is reviewed")).toBeInTheDocument();
    expect(screen.queryByTestId("deliverable-video")).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Open the work item" })).toHaveAttribute("href", `/c/acme/cases/${deliverableCaseId}`);
  });

  /**
   * The offer to loosen, where the person already is.
   *
   * The record earns it after the approval before this one, so the person reads it on the screen they just
   * approved on. The stop is the one the type's act names: `publish`.
   */
  it("offers to loosen the stop the act waits at", async () => {
    render({ stops: { [functionIds.shorts]: [stop({ cleanInARow: 23, offer: "a_sample" })] } });
    const offer = await screen.findByTestId("stop-offer-publish");
    expect(within(offer).getByText("You approved 23 in a row with no change. Move Publish to YouTube to one in 5?")).toBeInTheDocument();
  });

  it("makes no offer while the server offers nothing", async () => {
    render();
    expect(await screen.findByRole("button", { name: "Approve and publish" })).toBeInTheDocument();
    expect(screen.queryByTestId("stop-offer-publish")).toBeNull();
  });

  /** After "Ask for a change" the next move is the team's. The screen says so and offers no decision. */
  it("offers no approval while the step it is at is sent back, and says the team has it", async () => {
    const sentBackAt = "2026-10-30T18:00:00.000Z";
    const chain = [{ approvalId, title: "You approve", status: "revision_requested" as const, decidedBy: { kind: "user" as const, id: ids.operator }, decidedAt: sentBackAt, createdAt: at }];
    render({ groups: [waitingGroup({ items: [waitingItem({ chain })] })] });
    expect(await screen.findByText(/^You asked for a change on .*\. The team has it\.$/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and publish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask for a change" })).toBeNull();
  });

  /** A sent-back deliverable is not in the waiting queue. The screen reads its approval from the open approvals. */
  it("finds the sent-back approval when the waiting queue no longer holds the deliverable", async () => {
    const { tasks: _tasks, comments: _comments, ...sentBack } = approvalDetail({ status: "revision_requested", decidedBy: { kind: "user", id: ids.operator }, decidedAt: "2026-10-30T18:00:00.000Z" });
    mockFetch([
      { path: api(`/companies/${ids.company}/approvals?status=pending`), body: { items: [sentBack] } },
      ...routes({ groups: [] }),
    ]);
    renderWithProviders(<ReviewDeliverablePage caseId={deliverableCaseId} />, { company: company() });
    expect(await screen.findByText(/^You asked for a change on .*\. The team has it\.$/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and publish" })).toBeNull();
    expect(within(screen.getByTestId("approval-chain")).getByText("Publish the Ford video")).toBeInTheDocument();
  });

  it("shows the whole chain, so one step reads differently from three", async () => {
    render();
    const chain = await screen.findByTestId("approval-chain");
    expect(within(chain).getByText("Reviewer signed off")).toBeInTheDocument();
    expect(within(chain).getByText("You approve")).toBeInTheDocument();
  });
});
