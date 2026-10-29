import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Approval } from "@hindsight-os/shared";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { approvalId, assetId, businessFunction, deliverable, deliverableCaseId, functionIds, stop, teamRoutes, waitingGroup, waitingItem, withTrait } from "@/components/teams/test-fixtures";
import { ReviewDeliverablePage } from "./review-deliverable-page";

const at = "2026-10-28T09:00:00.000Z";

const approval = (): Approval & { tasks: unknown[]; comments: unknown[] } => ({
  id: approvalId,
  companyId: ids.company,
  kind: "generic",
  status: "pending",
  title: "Publish the Ford video",
  rationale: "",
  payload: {},
  subject: { kind: "unrenderable" },
  effect: { kind: "publish_deliverable", caseId: deliverableCaseId },
  effectState: "pending",
  effectError: null,
  requestedBy: null,
  decisionNote: null,
  decidedBy: null,
  decidedAt: null,
  createdAt: at,
  updatedAt: at,
  tasks: [],
  comments: [],
});

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [
  { path: api("/me"), body: me() },
  { path: api(`/companies/${ids.company}/cases/${deliverableCaseId}`), body: deliverable({ status: "open", resolvedAt: null }) },
  { path: api(`/companies/${ids.company}/cases/${deliverableCaseId}/events`), body: { items: [{ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7fa1", kind: "note", data: { body: "The closing line names 1913 on screen." }, actor: null, createdAt: at }] } },
  { path: api(`/companies/${ids.company}/approvals/detail/${approvalId}`), body: approval() },
  { path: api(`/companies/${ids.company}/approvals/${approvalId}`), body: approval() },
  { method: "POST" as const, path: api(`/companies/${ids.company}/approvals/${approvalId}/approve`), body: approval() },
  { method: "POST" as const, path: api(`/companies/${ids.company}/approvals/${approvalId}/request-revision`), body: approval() },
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

  it("shows the whole chain, so one step reads differently from three", async () => {
    render();
    const chain = await screen.findByTestId("approval-chain");
    expect(within(chain).getByText("Reviewer signed off")).toBeInTheDocument();
    expect(within(chain).getByText("You approve")).toBeInTheDocument();
  });
});
