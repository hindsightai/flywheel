import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { CasesPage } from "./cases-page";
import { caseId, caseRow, pipeline } from "./test-fixtures";

const base = api(`/companies/${ids.company}`);

const routes = (items = [caseRow()], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: new RegExp("/cases\\?status="), body: { items } },
  { path: `${base}/pipelines`, body: { items: [pipeline()] } },
  { method: "POST" as const, path: `${base}/cases`, status: 201, body: caseRow() },
];

describe("CasesPage", () => {
  it("shows each work item with its identifier, stage and who has it", async () => {
    mockFetch(routes());
    renderWithProviders(<CasesPage />, { company: company() });
    const row = await screen.findByTestId(`case-${caseId}`);
    expect(within(row).getByText("SUPPORT-1")).toBeInTheDocument();
    expect(within(row).getByText("The printer is on fire")).toBeInTheDocument();
    expect(within(row).getByText("Triage")).toBeInTheDocument();
    expect(within(row).getByText("Nobody has it")).toBeInTheDocument();
  });

  /** A blocked case says so in the list: it is the reason it is not moving. */
  it("names the blocker in the row", async () => {
    mockFetch(routes([caseRow({ blockers: [{ id: ids.task1, cause: "waiting_on_customer", detail: "", since: "2026-10-22T00:00:00.000Z", resolvedAt: null, createdBy: null }] })]));
    renderWithProviders(<CasesPage />, { company: company() });
    const row = await screen.findByTestId(`case-${caseId}`);
    expect(within(row).getByText("waiting_on_customer")).toBeInTheDocument();
  });

  it("says who has it when somebody does", async () => {
    mockFetch(routes([caseRow({ claimedByAgentId: ids.writer, claimedByAgentName: "Wren Ito", claimedAt: "2026-10-22T01:00:00.000Z" })]));
    renderWithProviders(<CasesPage />, { company: company() });
    expect(await screen.findByText("With Wren Ito")).toBeInTheDocument();
  });

  it("says there are none rather than showing an empty list", async () => {
    mockFetch(routes([]));
    renderWithProviders(<CasesPage />, { company: company() });
    expect(await screen.findByText("No work items yet.")).toBeInTheDocument();
  });

  it("files one with no pipeline", async () => {
    const calls = mockFetch(routes([]));
    renderWithProviders(<CasesPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "File a work item" }));
    await userEvent.type(screen.getByLabelText("What it is"), "The printer is on fire");
    await userEvent.click(screen.getByRole("button", { name: "File it" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({ title: "The printer is on fire", pipelineId: null });
  });

  /** The default is open: a list that opened on every case ever filed would be unreadable on day two. */
  it("asks for the open ones by default", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<CasesPage />, { company: company() });
    await screen.findByTestId(`case-${caseId}`);
    expect(calls.some((call) => call.url.includes("status=open"))).toBe(true);
  });
});
