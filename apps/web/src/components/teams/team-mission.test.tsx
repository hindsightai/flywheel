import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { DocumentDetail, DocumentRevision } from "@hindsight-os/shared";
import { agent, api, company, documentRow, ids, me } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { pipelineId } from "@/components/pipelines/test-fixtures";
import { stagedFunction, teamRoutes } from "@/components/teams/test-fixtures";
import { TeamSettings } from "./team-settings";
import { TeamMission } from "./team-mission";

const missionId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01";
const docsUrl = api(`/companies/${ids.company}/documents`);
const missionUrl = `${docsUrl}/${missionId}`;

const body = (strategy: string) =>
  ["# Mission", "", "## What we are trying to achieve", "", "Grow the channel's views.", "", "## Our strategy now", "", strategy, "", "## What we are testing", "", "## What we learned", ""].join("\n");

const revisionOf = (n: number, overrides: Partial<DocumentRevision> = {}): DocumentRevision => ({
  id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b0${n}`,
  companyId: ids.company,
  documentId: missionId,
  revisionNumber: n,
  body: body(`Strategy ${n}.`),
  author: { kind: "user", id: ids.operator },
  summary: null,
  createdAt: `2026-10-2${n}T10:00:00.000Z`,
  ...overrides,
});

const start = (): DocumentRevision[] => [
  revisionOf(1, { summary: "Started by Run a YouTube channel", author: { kind: "system", id: "00000000-0000-0000-0000-000000000000" } }),
  revisionOf(2, { summary: "A household name carries a video.", author: { kind: "agent", id: ids.cmo } }),
  revisionOf(3, { summary: "Answer the hook by 8 seconds.", author: { kind: "agent", id: ids.cmo } }),
];

/** The mission and its revisions, with a store the writes change, so a refresh shows what the server holds now. */
function missionRoutes(revisions = start()): { routes: MockRoute[]; store: () => DocumentRevision[] } {
  let store = [...revisions];
  const current = () => store[store.length - 1]!;
  const detail = (): DocumentDetail => ({
    ...documentRow({ id: missionId, ownerKind: "pipeline", ownerId: pipelineId, key: "mission", title: "Mission", currentRevisionId: current().id }),
    currentRevision: current(),
  });
  const add = (next: Omit<Partial<DocumentRevision>, "revisionNumber">) => {
    store = [...store, revisionOf(store.length + 1, { createdAt: "2026-10-29T10:00:00.000Z", ...next })];
    return detail();
  };
  const routes: MockRoute[] = [
    { path: `${docsUrl}?ownerKind=pipeline&ownerId=${pipelineId}`, body: () => ({ items: [documentRow({ id: missionId, ownerKind: "pipeline", ownerId: pipelineId, key: "mission", title: "Mission" }), documentRow({ ownerKind: "pipeline", ownerId: pipelineId })] }) },
    { path: missionUrl, body: () => detail() },
    { path: `${missionUrl}/revisions`, body: () => ({ items: [...store].reverse().map(({ body: _body, companyId: _companyId, ...summary }) => summary) }) },
    { method: "PUT", path: missionUrl, status: 200, body: (input: { body: string; summary?: string }) => add({ body: input.body, summary: input.summary ?? null }) },
    {
      method: "POST",
      path: new RegExp(`^${missionUrl}/revisions/\\d+/restore$`),
      status: 200,
      body: (_: unknown, url: string) => {
        const n = Number(url.split("/").at(-2));
        return add({ body: store[n - 1]!.body, summary: `Restored revision ${n}.` });
      },
    },
    { path: api("/me"), body: me() },
    { path: api(`/companies/${ids.company}/agents`), body: { items: [agent()] } },
  ];
  return { routes, store: () => store };
}

const renderMission = (revisions?: DocumentRevision[]) => {
  const { routes, store } = missionRoutes(revisions);
  const calls = mockFetch(routes);
  renderWithProviders(<TeamMission functions={[stagedFunction()]} />, { company: company() });
  return { calls, store };
};

const historyRow = async (n: number) => (await screen.findByText(`Revision ${n}`, { selector: "[data-testid='mission-history'] *" })).closest("li") as HTMLElement;

describe("TeamMission", () => {
  it("shows the mission on the team settings page, under its headings", async () => {
    const { routes } = missionRoutes();
    mockFetch([...routes, ...teamRoutes({ functions: [stagedFunction()] })]);
    renderWithProviders(<TeamSettings teamSlug="video-production" />, { company: company() });
    const block = await screen.findByTestId("team-mission");
    expect(within(block).getByRole("heading", { name: "Mission" })).toBeInTheDocument();
    expect(await within(block).findByText("Strategy 3.")).toBeInTheDocument();
    for (const heading of ["What we are trying to achieve", "Our strategy now", "What we are testing", "What we learned"]) {
      expect(within(block).getByText(heading)).toBeInTheDocument();
    }
    expect(within(block).getByText("Grow the channel's views.")).toBeInTheDocument();
    // The mission comes after the rules, as UX spec section 5.9 and the mock order the blocks.
    const rules = screen.getByTestId("team-rules");
    expect(rules.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("says which revision is current and who wrote it", async () => {
    renderMission();
    await waitFor(() => expect(screen.getByTestId("mission-current")).toHaveTextContent(/^Revision 3\. Written by Casey Morgan, Oct 23, 2026/));
  });

  it("lists each revision in History, with its author, time and reason", async () => {
    renderMission();
    const history = await screen.findByTestId("mission-history");
    expect(within(history).getByText("History")).toBeInTheDocument();
    const third = await historyRow(3);
    await waitFor(() => expect(third).toHaveTextContent("Casey Morgan"));
    expect(third).toHaveTextContent("Reason: Answer the hook by 8 seconds.");
    expect(third).toHaveTextContent("Oct 23, 2026");
    // The current revision is the text above. Nothing restores it.
    expect(within(third).queryByRole("button", { name: "Restore" })).not.toBeInTheDocument();
    expect(await historyRow(1)).toHaveTextContent("Reason: Started by Run a YouTube channel");
    expect(await historyRow(1)).toHaveTextContent("Hindsight OS");
  });

  it("names the person as You", async () => {
    renderMission([revisionOf(1, { summary: null })]);
    const first = await historyRow(1);
    await waitFor(() => expect(first).toHaveTextContent("You"));
    expect(first).toHaveTextContent("No reason given.");
  });

  it("restores a revision, and the page shows the text and the history the server holds now", async () => {
    const { calls } = renderMission();
    fireEvent.click(within(await historyRow(2)).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === `${missionUrl}/revisions/2/restore`)).toBe(true));
    expect(await screen.findByText("Strategy 2.")).toBeInTheDocument();
    const fourth = await historyRow(4);
    expect(fourth).toHaveTextContent("Reason: Restored revision 2.");
    await waitFor(() => expect(fourth).toHaveTextContent("You"));
  });

  it("lets the person change the mission and say why", async () => {
    const { calls } = renderMission();
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    const text = screen.getByLabelText("The mission");
    expect((text as HTMLTextAreaElement).value).toBe(body("Strategy 3."));
    fireEvent.change(text, { target: { value: body("Strategy from you.") } });
    fireEvent.change(screen.getByLabelText("Why you change it"), { target: { value: "I want shorter videos." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.url === missionUrl)?.body).toEqual({ body: body("Strategy from you."), summary: "I want shorter videos." }));
    expect(await screen.findByText("Strategy from you.")).toBeInTheDocument();
    expect(await historyRow(4)).toHaveTextContent("Reason: I want shorter videos.");
  });

  it("saves a change with no reason, because the reason is optional for the person", async () => {
    const { calls } = renderMission();
    fireEvent.click(await screen.findByRole("button", { name: "Change" }));
    fireEvent.change(screen.getByLabelText("The mission"), { target: { value: body("Strategy from you.") } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT" && call.url === missionUrl)?.body).toEqual({ body: body("Strategy from you.") }));
  });

  it("shows an empty section as its heading alone", async () => {
    renderMission();
    const testing = (await screen.findByText("What we are testing")).closest("[data-testid='mission-section']") as HTMLElement;
    expect(testing).toHaveTextContent(/^What we are testing$/);
  });

  it("shows nothing for a function with no pipeline, so no mission", () => {
    mockFetch([]);
    renderWithProviders(<TeamMission functions={[stagedFunction({ pipelineId: null })]} />, { company: company() });
    expect(screen.queryByTestId("team-mission")).not.toBeInTheDocument();
  });
});
