import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { DocumentRevisionSummary } from "@hindsight-os/shared";
import { api, cmo, company, documentRow, ids, me, writer } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { CharterEditor } from "../../../src/components/agents/charter-editor";

const charterId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9c01";
const docsUrl = api(`/companies/${ids.company}/documents`);
const charterUrl = `${docsUrl}/${charterId}`;

const revisionOf = (n: number, overrides: Partial<DocumentRevisionSummary> = {}): DocumentRevisionSummary => ({
  id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9d0${n}`,
  documentId: charterId,
  revisionNumber: n,
  author: { kind: "user", id: ids.operator },
  summary: null,
  createdAt: `2026-10-2${n}T10:00:00.000Z`,
  ...overrides,
});

const start = (): DocumentRevisionSummary[] => [revisionOf(1), revisionOf(2, { author: { kind: "agent", id: ids.writer }, summary: "Short drafts got more replies." })];

/** The charter document and its revisions, with a store the restore changes. */
function charterRoutes(revisions = start()): MockRoute[] {
  let store = [...revisions];
  return [
    { path: `${docsUrl}?ownerKind=agent&ownerId=${ids.writer}`, body: { items: [documentRow({ id: charterId, ownerKind: "agent", ownerId: ids.writer, key: "charter", title: "Charter" })] } },
    { path: `${charterUrl}/revisions`, body: () => ({ items: [...store].reverse() }) },
    {
      method: "POST",
      path: new RegExp(`^${charterUrl}/revisions/\\d+/restore$`),
      status: 200,
      body: (_: unknown, url: string) => {
        const n = Number(url.split("/").at(-2));
        store = [...store, revisionOf(store.length + 1, { summary: `Restored revision ${n}.`, createdAt: "2026-10-29T10:00:00.000Z" })];
        return { ...documentRow({ id: charterId, ownerKind: "agent", ownerId: ids.writer, key: "charter", title: "Charter" }), currentRevision: { ...store[store.length - 1]!, companyId: ids.company, body: "Write long." } };
      },
    },
    { path: api("/me"), body: me() },
    { path: api(`/companies/${ids.company}/agents`), body: { items: [cmo(), writer()] } },
  ];
}

const historyRow = async (n: number) => (await screen.findByText(`Revision ${n}`, { selector: "[data-testid='charter-history'] *" })).closest("li") as HTMLElement;

describe("CharterEditor", () => {
  it("lists each revision of the charter, with its author, time and reason", async () => {
    mockFetch(charterRoutes());
    renderWithProviders(<CharterEditor agent={writer({ charter: "Write short." })} />, { company: company() });
    const history = await screen.findByTestId("charter-history");
    expect(within(history).getByText("History")).toBeInTheDocument();
    const second = await historyRow(2);
    await waitFor(() => expect(second).toHaveTextContent("Wren Ito"));
    expect(second).toHaveTextContent("Reason: Short drafts got more replies.");
    expect(second).toHaveTextContent("Oct 22, 2026");
    // The current revision is the text above. Nothing restores it.
    expect(within(second).queryByRole("button", { name: "Restore" })).not.toBeInTheDocument();
    const first = await historyRow(1);
    await waitFor(() => expect(first).toHaveTextContent("Local Operator"));
    expect(first).toHaveTextContent("No reason given.");
  });

  it("restores an earlier revision through the restore route", async () => {
    const calls = mockFetch(charterRoutes());
    renderWithProviders(<CharterEditor agent={writer({ charter: "Write short." })} />, { company: company() });
    fireEvent.click(within(await historyRow(1)).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === `${charterUrl}/revisions/1/restore`)).toBe(true));
    expect(await historyRow(3)).toHaveTextContent("Reason: Restored revision 1.");
  });

  it("says when the charter has no history yet", async () => {
    mockFetch([{ path: `${docsUrl}?ownerKind=agent&ownerId=${ids.writer}`, body: { items: [] } }, { path: api("/me"), body: me() }]);
    renderWithProviders(<CharterEditor agent={writer({ charter: "Write short." })} />, { company: company() });
    expect(await screen.findByText("No revisions yet. Your next save starts the history.")).toBeInTheDocument();
  });

  it("offers no Restore on a retired agent", async () => {
    mockFetch(charterRoutes());
    renderWithProviders(<CharterEditor agent={writer({ charter: "Write short.", status: "retired" })} />, { company: company() });
    const first = await historyRow(1);
    expect(within(first).queryByRole("button", { name: "Restore" })).not.toBeInTheDocument();
  });
});
