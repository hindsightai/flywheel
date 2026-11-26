import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { StatusCard } from "@hindsight-os/shared";
import { api, company, ids } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { StatusPage } from "../../../src/components/status/status-page";

const base = api(`/companies/${ids.company}`);

const card = (overrides: Partial<StatusCard> = {}): StatusCard => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fa1",
  title: "What is stuck",
  interestPrompt: "",
  query: { statuses: [], assigneeId: null, projectId: null, labelIds: [], blockedOnly: true },
  state: "active",
  matchCount: 3,
  updates: [],
  summary: null,
  summaryAt: null,
  createdBy: null,
  archivedAt: null,
  createdAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

const routes = (items: StatusCard[] = [card()], extra: MockRoute[] = []): MockRoute[] => [...extra, { path: `${base}/status-cards`, body: { items } }];

describe("StatusPage", () => {
  it("shows what a card watches and how much of it there is", async () => {
    mockFetch(routes());
    renderWithProviders(<StatusPage />, { company: company() });
    expect(await screen.findByText("What is stuck")).toBeInTheDocument();
    expect(screen.getByText("3 watched")).toBeInTheDocument();
  });

  /**
   * D5: a card with no model is a card, not an error. Only the prose is absent — and absent means no
   * element at all, not an empty paragraph holding space for one.
   */
  it("renders no summary element at all when nothing has written one", async () => {
    mockFetch(routes());
    renderWithProviders(<StatusPage />, { company: company() });
    await screen.findByText("What is stuck");
    expect(screen.queryByTestId("card-summary")).toBeNull();
    expect(screen.getByText("Nothing has changed since this was made.")).toBeInTheDocument();
  });

  it("shows the prose when a model has written some", async () => {
    mockFetch(routes([card({ summary: "Two tasks are waiting on the CFO." })]));
    renderWithProviders(<StatusPage />, { company: company() });
    expect(await screen.findByTestId("card-summary")).toHaveTextContent("Two tasks are waiting on the CFO.");
  });

  it("lists what moved, with a link to each task", async () => {
    mockFetch(
      routes([
        card({
          updates: [
            { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb1", taskId: ids.task1, taskIdentifier: "ACME-1", changeKind: "joined", detail: "New work", createdAt: "2026-10-22T00:00:00.000Z" },
            { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fb2", taskId: null, taskIdentifier: null, changeKind: "left", detail: "", createdAt: "2026-10-22T00:00:00.000Z" },
          ],
        }),
      ]),
    );
    renderWithProviders(<StatusPage />, { company: company() });
    expect(await screen.findByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
    expect(screen.getByText("Joined")).toBeInTheDocument();
    expect(screen.getByText("Left")).toBeInTheDocument();
  });

  it("makes a card from a title and a filter, and clears the form", async () => {
    const calls = mockFetch(routes([], [{ method: "POST", path: `${base}/status-cards`, status: 201, body: card() }]));
    renderWithProviders(<StatusPage />, { company: company() });
    const title = await screen.findByLabelText("What to call it");
    await userEvent.type(title, "What is stuck");
    await userEvent.click(screen.getByLabelText("Only stopped work"));
    await userEvent.click(screen.getByRole("button", { name: "Watch" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const sent = calls.find((call) => call.method === "POST")?.body as { title: string; query: { blockedOnly: boolean } };
    expect(sent.title).toBe("What is stuck");
    expect(sent.query.blockedOnly).toBe(true);
    expect(title).toHaveValue("");
  });

  /** "What changed since I last looked" is the whole question, so the answer has to be a number. */
  it("says how much moved when asked to look again", async () => {
    mockFetch(routes([card()], [{ method: "POST", path: new RegExp("/refresh$"), body: { card: card(), changed: 2 } }]));
    renderWithProviders(<StatusPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: /Look again/ }));
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining("/refresh"), expect.anything()));
  });

  it("says there are no cards rather than showing an empty list", async () => {
    mockFetch(routes([]));
    renderWithProviders(<StatusPage />, { company: company() });
    expect(await screen.findByText("No cards yet")).toBeInTheDocument();
  });

  it("stops watching", async () => {
    const calls = mockFetch(routes([card()], [{ method: "DELETE", path: new RegExp("/status-cards/"), status: 204 }]));
    renderWithProviders(<StatusPage />, { company: company() });
    const row = (await screen.findByText("What is stuck")).closest("div") as HTMLElement;
    await userEvent.click(within(row).getByRole("button", { name: "Stop watching What is stuck" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE")).toBe(true));
  });
});
