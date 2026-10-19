import { screen, within } from "@testing-library/react";
import { api, cmo, company, ids, inbox, me, writer } from "@/test/fixtures";
import { mockFetch, pendingFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { InboxPage } from "./inbox-page";

const base = api(`/companies/${ids.company}`);
const routes = (items = inbox().items): MockRoute[] => [
  { path: `${base}/inbox`, body: { items, unreadCount: items.filter((i) => i.unread).length } },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];

describe("InboxPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    renderWithProviders(<InboxPage />, { company: company() });
    expect(screen.getByTestId("table-skeleton")).toBeInTheDocument();
  });

  it("says nothing needs you and points at tasks when empty", async () => {
    mockFetch(routes([]));
    renderWithProviders(<InboxPage />, { company: company() });
    expect(await screen.findByText("Nothing needs you")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to tasks" })).toHaveAttribute("href", "/c/acme/tasks");
  });

  it("groups items by reason, review first, with a reason chip on every row", async () => {
    mockFetch(routes());
    renderWithProviders(<InboxPage />, { company: company() });
    const headings = await screen.findAllByRole("heading", { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(["Awaiting review", "Assigned to you"]);

    const review = screen.getByRole("region", { name: "Awaiting review" });
    expect(within(review).getByRole("link", { name: "ACME-2 Record voiceover" })).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
    expect(within(review).getAllByRole("link")).toHaveLength(1); // identifier and title are one link
    expect(within(review).getByText("Record voiceover")).toBeInTheDocument();
    expect(within(review).getByText("In review")).toBeInTheDocument();
    expect(within(review).getByText("Urgent")).toBeInTheDocument();
    expect(within(review).getAllByText("Awaiting review")).toHaveLength(2); // heading + chip

    const mine = screen.getByRole("region", { name: "Assigned to you" });
    expect(within(mine).getByRole("link", { name: "ACME-1 Write the script" })).toBeInTheDocument();
    expect(await within(mine).findByText("Local Operator")).toBeInTheDocument();
  });
});
