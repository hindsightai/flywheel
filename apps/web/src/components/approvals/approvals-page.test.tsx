import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, approval, cmo, company, ids, me, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ApprovalsPage } from "./approvals-page";

const base = api(`/companies/${ids.company}`);
const post = { kind: "post", body: "We shipped it.", imageUrl: null, account: "linkedin:acme", scheduledAt: null } as const;

const launch = () => approval({ title: "Publish the launch post", subject: post });
const ads = () => approval({ id: ids.approval2, title: "Spend $200 on ads", rationale: "The campaign needs a budget." });
const declined = () => approval({ id: ids.approval3, title: "Buy the big plan", status: "rejected", decisionNote: "Too early for that.", decidedBy: { kind: "user", id: ids.operator }, decidedAt: "2026-10-19T09:00:00.000Z" });

const routes = (pending = [launch(), ads()]): MockRoute[] => [
  { path: `${base}/approvals?status=pending`, body: { items: pending } },
  { path: `${base}/approvals?status=all`, body: { items: [...pending, declined()] } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

const open = () => renderWithProviders(<ApprovalsPage />, { company: company() });

describe("ApprovalsPage", () => {
  it("lists one card per pending approval, with the thing being approved on the card and a link to it", async () => {
    mockFetch(routes());
    open();
    expect(await screen.findByRole("link", { name: "Publish the launch post" })).toHaveAttribute("href", `/c/acme/approvals/${ids.approval}`);
    expect(screen.getAllByRole("article")).toHaveLength(2);
    // Allowed enhancement 2: the post itself is on the card, so the decision needs no navigation.
    expect(screen.getByText("We shipped it.")).toBeInTheDocument();
    expect(screen.getByText("The campaign needs a budget.")).toBeInTheDocument();
  });

  it("shows a skeleton, then the empty state when nothing is waiting", async () => {
    pendingFetch();
    const { unmount } = open();
    expect(screen.getByTestId("table-skeleton")).toBeInTheDocument();
    unmount();
    mockFetch(routes([]));
    open();
    expect(await screen.findByText("Nothing is waiting for a decision")).toBeInTheDocument();
  });

  it("keeps the gradient off the list: one card per approval means no single primary action here", async () => {
    mockFetch(routes());
    const { container } = open();
    await screen.findByRole("link", { name: "Publish the launch post" });
    // `Avatar` paints itself with the same gradient token, so the rule is about buttons: one primary action per view.
    expect(container.querySelectorAll("button.bg-primary-gradient")).toHaveLength(0);
  });

  it("approves and declines from the card, each to its own route", async () => {
    const calls = mockFetch([...routes(), { method: "POST", path: `${base}/approvals/${ids.approval}/approve`, body: () => approval({ status: "approved" }) }, { method: "POST", path: `${base}/approvals/${ids.approval2}/reject`, body: () => approval({ id: ids.approval2, status: "rejected" }) }]);
    open();
    const cards = await screen.findAllByRole("article");
    await userEvent.click(within(cards[0] as HTMLElement).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === `${base}/approvals/${ids.approval}/approve`)).toBe(true));
    await userEvent.click(within(cards[1] as HTMLElement).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === `${base}/approvals/${ids.approval2}/reject`)).toBe(true));
  });

  it("asks for a revision with a note, and never offers a Resubmit", async () => {
    const calls = mockFetch([...routes(), { method: "POST", path: `${base}/approvals/${ids.approval}/request-revision`, body: () => approval({ status: "revision_requested", decisionNote: "Shorten it." }) }]);
    open();
    const card = (await screen.findAllByRole("article"))[0] as HTMLElement;
    expect(within(card).queryByRole("textbox")).toBeNull();
    await userEvent.click(within(card).getByRole("button", { name: "Ask for a revision" }));
    await userEvent.type(within(card).getByRole("textbox"), "Shorten it.");
    await userEvent.click(within(card).getByRole("button", { name: "Send it back" }));
    await waitFor(() => expect(calls.find((c) => c.url === `${base}/approvals/${ids.approval}/request-revision`)?.body).toEqual({ decisionNote: "Shorten it." }));
    // Resubmission is the requester's, and the requester is an agent.
    expect(screen.queryByRole("button", { name: /resubmit/i })).not.toBeInTheDocument();
  });

  it("shows a decided approval on the all tab with its status and note, and no buttons", async () => {
    mockFetch(routes());
    open();
    await userEvent.click(await screen.findByRole("tab", { name: "All" }));
    const card = await screen.findByRole("article", { name: "Buy the big plan" });
    expect(within(card).getByText("Declined")).toBeInTheDocument();
    expect(within(card).getByText("Too early for that.")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Approve" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Decline" })).toBeNull();
    expect(screen.queryByRole("button", { name: /resubmit/i })).not.toBeInTheDocument();
  });
});
