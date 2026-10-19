import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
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

  it("groups items by reason, review first, with a reason chip, unread styling, and a dismiss control on every row", async () => {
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
    const reviewRow = within(review).getByRole("listitem");
    expect(within(reviewRow).getByText("Unread")).toBeInTheDocument();
    expect(within(reviewRow).getByRole("button", { name: "Dismiss ACME-2" })).toBeInTheDocument();

    const mine = screen.getByRole("region", { name: "Assigned to you" });
    expect(within(mine).getByRole("link", { name: "ACME-1 Write the script" })).toBeInTheDocument();
    expect(await within(mine).findByText("Local Operator")).toBeInTheDocument();
    const mineRow = within(mine).getByRole("listitem");
    expect(within(mineRow).queryByText("Unread")).toBeNull();
    expect(within(mineRow).getByRole("button", { name: "Dismiss ACME-1" })).toBeInTheDocument();
  });

  it("dismisses a row and refreshes the inbox", async () => {
    const user = userEvent.setup();
    let items = inbox().items;
    const calls = mockFetch([
      { path: `${base}/inbox`, body: () => ({ items, unreadCount: items.filter((i) => i.unread).length }) },
      { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
      { path: api("/me"), body: me() },
      {
        method: "POST",
        path: `${base}/tasks/${ids.task2}/dismiss`,
        status: 204,
        body: () => {
          items = items.filter((i) => i.task.id !== ids.task2);
          return undefined;
        },
      },
    ]);
    renderWithProviders(<InboxPage />, { company: company() });
    await user.click(await screen.findByRole("button", { name: "Dismiss ACME-2" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("ACME-2 dismissed"));
    expect(calls.some((c) => c.method === "POST" && c.url === `${base}/tasks/${ids.task2}/dismiss`)).toBe(true);
    await waitFor(() => expect(screen.queryByRole("link", { name: "ACME-2 Record voiceover" })).toBeNull());
    expect(screen.queryByRole("region", { name: "Awaiting review" })).toBeNull();
    expect(screen.getByRole("region", { name: "Assigned to you" })).toBeInTheDocument();
  });
});
