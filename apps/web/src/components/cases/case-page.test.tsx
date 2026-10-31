import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Case } from "@hindsight-os/shared";
import { api, company, ids, me, taskDetail, writer } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { CasePage } from "./case-page";
import { businessFunction, functionIds, typeIds } from "@/components/teams/test-fixtures";
import { caseId, caseRow, stageIds } from "./test-fixtures";

const base = api(`/companies/${ids.company}`);

const routes = (current: Case = caseRow(), extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/cases/${caseId}`, body: current },
  { path: `${base}/cases/${caseId}/events`, body: { items: [{ id: ids.activity, kind: "created", data: {}, actor: null, createdAt: "2026-10-22T00:00:00.000Z" }] } },
  { path: `${base}/cases/${caseId}/rollup`, body: { caseId, status: current.status, total: 1, open: 1, resolved: 0, blocked: 0, allDone: false } },
  { path: `${base}/cases/${caseId}/tree`, body: { root: current, children: [] } },
  { path: `${base}/cases/${caseId}/automation`, body: { items: [] } },
  { path: `${base}/agents`, body: { items: [writer()] } },
  { method: "POST" as const, path: `${base}/cases/${caseId}/transition`, status: 200, body: caseRow({ stageId: stageIds.working, stageName: "Working" }) },
  { method: "POST" as const, path: `${base}/cases/${caseId}/resolve`, status: 200, body: caseRow({ status: "resolved", resolvedAt: "2026-10-22T02:00:00.000Z", resolution: "Fixed" }) },
  { method: "POST" as const, path: `${base}/cases/${caseId}/reopen`, status: 200, body: caseRow() },
  { method: "POST" as const, path: `${base}/cases/${caseId}/claim`, status: 200, body: caseRow({ claimedByAgentId: ids.writer, claimedByAgentName: "Wren Ito" }) },
  { method: "POST" as const, path: `${base}/cases/${caseId}/release`, status: 200, body: caseRow() },
  { method: "POST" as const, path: `${base}/cases/${caseId}/blockers`, status: 201, body: caseRow() },
  { method: "POST" as const, path: `${base}/cases/${caseId}/notes`, status: 201, body: { items: [] } },
];

describe("one case", () => {
  it("shows what it is, where it is, and that nobody has it", async () => {
    mockFetch(routes());
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    expect(await screen.findByRole("heading", { name: "The printer is on fire" })).toBeInTheDocument();
    expect(screen.getByText("SUPPORT-1")).toBeInTheDocument();
    expect(screen.getByText("Triage")).toBeInTheDocument();
    expect(screen.getByText("Nobody has it")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Take it" })).toBeInTheDocument();
  });

  /**
   * The move control offers only the stages the graph allows.
   *
   * A button that produced a refusal would be a button that should not have been there: the server would
   * say "Triage does not lead to Done", and the person would rightly ask why they were offered it.
   */
  it("offers only the next stages the pipeline allows", async () => {
    mockFetch(routes());
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    expect(await screen.findByRole("button", { name: "Working" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  });

  it("moves it along an edge", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Working" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/transition"))).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/transition"))?.body).toMatchObject({ toStageId: stageIds.working });
  });

  /** A terminal stage says so rather than showing an empty picker. */
  it("says nothing follows a terminal stage", async () => {
    mockFetch(routes(caseRow({ stageId: stageIds.done, stageName: "Done", nextStages: [] })));
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    expect(await screen.findByText("Nothing follows this stage")).toBeInTheDocument();
  });

  it("takes it for an agent, and puts it back", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    await userEvent.click(await screen.findByRole("combobox", { name: "Take it" }));
    await userEvent.click(await screen.findByRole("option", { name: "Wren Ito" }));
    await userEvent.click(screen.getByRole("button", { name: "Take it" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/claim"))).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/claim"))?.body).toEqual({ agentId: ids.writer });
  });

  it("offers to put it back once somebody has it", async () => {
    const calls = mockFetch(routes(caseRow({ claimedByAgentId: ids.writer, claimedByAgentName: "Wren Ito", claimedAt: "2026-10-22T01:00:00.000Z" })));
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Put it back" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/release"))).toBe(true));
    expect(screen.queryByRole("button", { name: "Take it" })).toBeNull();
  });

  it("resolves it with a sentence", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    await userEvent.type(await screen.findByLabelText("How it was resolved"), "Replaced the printer");
    await userEvent.click(screen.getByRole("button", { name: "Resolve" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/resolve"))).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/resolve"))?.body).toEqual({ resolution: "Replaced the printer" });
  });

  it("shows the resolution and offers to open it again once it is finished", async () => {
    mockFetch(routes(caseRow({ status: "resolved", resolvedAt: "2026-10-22T02:00:00.000Z", resolution: "Replaced the printer", nextStages: [] })));
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    expect(await screen.findByText("Replaced the printer")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open again" })).toBeInTheDocument();
    // And no move controls: a finished case does not move.
    expect(screen.queryByRole("button", { name: "Working" })).toBeNull();
  });

  it("says what is in the way, and clears it", async () => {
    const blocked = caseRow({ blockers: [{ id: ids.task2, cause: "waiting_on_customer", detail: "Asked for the log", since: "2026-10-22T00:00:00.000Z", resolvedAt: null, createdBy: null }] });
    const calls = mockFetch(routes(blocked, [{ method: "DELETE" as const, path: new RegExp("/blockers/[0-9a-f-]+$"), status: 200, body: caseRow() }]));
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    expect(await screen.findByText("Asked for the log")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE")).toBe(true));
  });

  /** The work task is the agent's conversation on the page. An output task stays a link. */
  it("shows the agent on the work task, and lists the other tasks", async () => {
    mockFetch(
      routes(
        caseRow({
          tasks: [
            { taskId: ids.task1, taskIdentifier: "ACME-1", taskTitle: "Look at it", taskStatus: "todo", role: "work", assignee: null, blocked: null },
            { taskId: ids.task2, taskIdentifier: "ACME-2", taskTitle: "The report", taskStatus: "done", role: "output", assignee: null, blocked: null },
          ],
        }),
        [
          { path: `${base}/tasks/${ids.task1}`, body: taskDetail({ title: "Look at it" }) },
          { path: `${base}/tasks/${ids.task1}/runs`, body: { items: [], nextCursor: null } },
          { path: `${base}/tasks/${ids.task1}/thread`, body: { items: [] } },
          { path: `${base}/projects`, body: { items: [] } },
          { path: api("/me"), body: me() },
        ],
      ),
    );
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    expect(await screen.findByTestId("agent-on-it")).toHaveTextContent("What the agent did");
    expect(screen.getByRole("textbox", { name: "Comment" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "ACME-2" })).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
    expect(screen.queryByRole("link", { name: "ACME-1" })).toBeNull();
  });

  it("renders the timeline as sentences", async () => {
    mockFetch(
      routes(caseRow(), [
        {
          path: `${base}/cases/${caseId}/events`,
          body: {
            items: [
              { id: ids.activity, kind: "created", data: {}, actor: null, createdAt: "2026-10-22T00:00:00.000Z" },
              { id: ids.activity2, kind: "transitioned", data: { fromStage: "Triage", toStage: "Working" }, actor: null, createdAt: "2026-10-22T01:00:00.000Z" },
            ],
          },
        },
      ]),
    );
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    expect(await screen.findByText("Filed")).toBeInTheDocument();
    expect(screen.getByText("Moved from Triage to Working")).toBeInTheDocument();
  });

  it("leaves a note on the timeline", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    await userEvent.type(await screen.findByLabelText("Leave a note"), "Customer called again");
    await userEvent.click(screen.getByRole("button", { name: "Add note" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/notes"))).toBe(true));
    expect(calls.find((call) => call.url.endsWith("/notes"))?.body).toEqual({ body: "Customer called again" });
  });

  /** Only a failure is retryable: a skip did the right thing and a run already made the task. */
  it("offers a retry on a failed automation attempt and on nothing else", async () => {
    mockFetch(
      routes(caseRow(), [
        {
          path: `${base}/cases/${caseId}/automation`,
          body: {
            items: [
              { id: ids.invocation, stageId: stageIds.triage, stageName: "Triage", outcome: "failed", detail: "No such agent", taskId: null, taskIdentifier: null, attempt: 1, createdAt: "2026-10-22T00:00:00.000Z" },
              { id: ids.invocation2, stageId: stageIds.triage, stageName: "Triage", outcome: "skipped", detail: "This stage runs nothing.", taskId: null, taskIdentifier: null, attempt: 1, createdAt: "2026-10-22T00:00:00.000Z" },
            ],
          },
        },
      ]),
    );
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "What ran" }));
    expect(await screen.findByText("No such agent")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Try again" })).toHaveLength(1);
  });

  it("says how the whole thing stands when the case has children", async () => {
    mockFetch(
      routes(caseRow({ childCount: 2 }), [
        { path: `${base}/cases/${caseId}/rollup`, body: { caseId, status: "open", total: 3, open: 2, resolved: 1, blocked: 0, allDone: false } },
        { path: `${base}/cases/${caseId}/tree`, body: { root: caseRow(), children: [{ case: caseRow({ id: ids.task3, identifier: "SUPPORT-2", title: "Part two" }), childCount: 0 }] } },
      ]),
    );
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    expect(await screen.findByTestId("case-rollup")).toHaveTextContent("1 of 3 finished");
    // The children come from their own request, so the section arrives after the case does.
    await waitFor(() => expect(screen.queryByText("Parts of this")).not.toBeNull());
    expect(screen.getByText("Part two")).toBeInTheDocument();
  });
  /** Run three: a card's work item page said "Nothing follows this stage" and not the card. */
  it("shows a deliverable's own text above the controls", async () => {
    const card = caseRow({ title: "Acme vs Paperclip", description: "## Why we win\n\nPricing is half of theirs.", businessFunctionId: functionIds.shorts, deliverableTypeId: typeIds.shortVideo, nextStages: [] });
    mockFetch(routes(card, [{ path: `${base}/business-functions`, body: { items: [businessFunction()] } }]));
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    expect(await screen.findByText(/Pricing is half of theirs\./)).toBeInTheDocument();
    expect(screen.getByText("Nothing follows this stage")).toBeInTheDocument();
  });

  it("keeps a work item that is no deliverable to its controls", async () => {
    mockFetch(routes(caseRow(), [{ path: `${base}/business-functions`, body: { items: [businessFunction()] } }]));
    renderWithProviders(<CasePage caseId={caseId} />, { company: company() });
    expect(await screen.findByRole("button", { name: "Working" })).toBeInTheDocument();
    expect(screen.queryByText("It is quite on fire.")).toBeNull();
  });
});
