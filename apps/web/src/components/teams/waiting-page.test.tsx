import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { caseRow } from "@/components/cases/test-fixtures";
import { functionIds, teamIds, teamRoutes, waitingGroup, waitingItem } from "@/components/teams/test-fixtures";
import { WaitingPage } from "./waiting-page";

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [{ path: api("/me"), body: me() }, ...teamRoutes(extra)];

const decision = waitingItem({
  case: caseRow({
    id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f91",
    identifier: "MEDA-428",
    title: "Which function takes the 2 November slot?",
    businessFunctionId: functionIds.sre,
    deliverableTypeId: null,
    asks: { verb: "decide", options: [{ key: "devrel", label: "Give the slot to DevRel", detail: "" }] },
  }),
  chain: [],
});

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
    expect(within(cards[1]!).getByText("Nobody has sent this for approval.")).toBeInTheDocument();
  });

  it("opens a deliverable in the review screen and a decision on its own work item", async () => {
    mockFetch(routes({ groups: [waitingGroup({ items: [waitingItem(), decision] })] }));
    renderWithProviders(<WaitingPage teamSlug="video-production" />, { company: company() });
    const cards = await screen.findAllByTestId("waiting-card");
    expect(within(cards[0]!).getByRole("link", { name: /Ford/ })).toHaveAttribute("href", "/c/acme/review/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f31");
    expect(within(cards[1]!).getByRole("link", { name: /2 November/ })).toHaveAttribute("href", "/c/acme/cases/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f91");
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

  it("reads the whole company when no team is named", async () => {
    mockFetch(routes());
    renderWithProviders(<WaitingPage />, { company: company() });
    expect(await screen.findByRole("heading", { name: "1 work item waits on you" })).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith(api(`/companies/${ids.company}/waiting`), expect.anything());
  });
});
