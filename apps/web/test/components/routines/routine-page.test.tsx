import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Routine, RoutineRun, RoutineTrigger } from "@hindsightai/shared";
import { api, company, documentRow, ids } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { pipelineId } from "@/components/pipelines/test-fixtures";
import { detail, skill } from "@/components/skills/test-fixtures";
import { businessFunction, functionIds, teamIds } from "@/components/teams/test-fixtures";
import { RoutinePage } from "../../../src/components/routines/routine-page";

const base = api(`/companies/${ids.company}`);
const routineId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f40";
const triggerId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f41";
const SECRET = "flywheel_rt_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcd";

const trigger = (overrides: Partial<RoutineTrigger> = {}): RoutineTrigger => ({
  id: triggerId,
  kind: "schedule",
  enabled: true,
  schedule: { kind: "interval", everyMinutes: 1440 },
  describes: "Every day",
  nextDueAt: "2026-10-23T09:00:00.000Z",
  lastFiredAt: null,
  publicId: null,
  publicUrl: null,
  secretRotatedAt: null,
  createdAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

const publicTrigger = () => trigger({ kind: "public", schedule: null, describes: "When something posts to its address", nextDueAt: null, publicId: "abc123", publicUrl: "/api/v1/routine-triggers/public/abc123/fire" });

const routine = (overrides: Partial<Routine> = {}): Routine => ({
  id: routineId,
  documentIds: [],
  name: "Morning standup",
  description: "Every weekday.",
  instructions: "Read the board.",
  taskTitle: "Standup for {date}",
  agentId: ids.writer,
  agentName: "Wren Ito",
  projectId: null,
  projectName: null,
  businessFunctionId: null,
  priority: 0,
  enabled: true,
  skipWhenOpen: true,
  onOverlap: "skip",
  onMissed: "skip",
  skipWhenQuiet: false,
  keptKey: null,
  skills: [],
  triggers: [trigger()],
  lastRun: null,
  nextDueAt: "2026-10-23T09:00:00.000Z",
  late: false,
  lateSince: null,
  revisionCount: 2,
  createdBy: null,
  createdAt: "2026-10-22T00:00:00.000Z",
  updatedAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

const run = (overrides: Partial<RoutineRun> = {}): RoutineRun => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f42",
  routineId,
  routineName: "Morning standup",
  triggerId: null,
  trigger: "manual",
  outcome: "skipped",
  taskId: null,
  taskIdentifier: null,
  taskStatus: null,
  summary: null,
  detail: "The routine is off.",
  startedBy: null,
  createdAt: "2026-10-22T09:00:00.000Z",
  ...overrides,
});

const routes = (current: Routine = routine(), extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/routines/${routineId}`, body: current },
  { path: `${base}/skills`, body: { items: [] } },
  { path: `${base}/business-functions`, body: { items: [] } },
  {
    path: `${base}/routines/${routineId}/next-fires`,
    body: {
      items: [
        { at: "2026-10-31T13:15:00.000Z", triggerId, outcome: "runs" },
        { at: "2026-11-01T14:15:00.000Z", triggerId, outcome: "skipped_if_open" },
        { at: "2026-11-02T14:15:00.000Z", triggerId, outcome: "skipped_if_open" },
        { at: "2026-11-03T14:15:00.000Z", triggerId, outcome: "skipped_if_open" },
        { at: "2026-11-04T14:15:00.000Z", triggerId, outcome: "skipped_if_open" },
      ],
    },
  },
  { path: `${base}/routines/${routineId}/runs`, body: { items: [run()] } },
  { path: `${base}/routines/${routineId}/revisions`, body: { items: [{ revisionNumber: 2, definition: {}, summary: "Moved it", author: null, createdAt: "2026-10-22T01:00:00.000Z" }, { revisionNumber: 1, definition: {}, summary: "Created", author: null, createdAt: "2026-10-22T00:00:00.000Z" }] } },
  { method: "PATCH" as const, path: `${base}/routines/${routineId}`, status: 200, body: current },
  { method: "POST" as const, path: `${base}/routines/${routineId}/triggers`, status: 201, body: { ...publicTrigger(), secret: SECRET } },
  { method: "POST" as const, path: `${base}/routines/${routineId}/triggers/${triggerId}/rotate-secret`, status: 200, body: { ...publicTrigger(), secret: SECRET } },
  { method: "POST" as const, path: `${base}/routines/${routineId}/triggers/${triggerId}/test`, status: 200, body: { run: run({ trigger: "test", detail: "Test fire: nothing was created." }) } },
  { method: "DELETE" as const, path: `${base}/routines/${routineId}/triggers/${triggerId}`, status: 204 },
  { method: "POST" as const, path: new RegExp("/revisions/\\d+/restore$"), status: 200, body: current },
  { method: "POST" as const, path: `${base}/routines/${routineId}/run`, status: 200, body: { run: run() } },
];

describe("one routine", () => {
  it("shows the five sections its URL names", async () => {
    mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="overview" />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Morning standup" })).toBeInTheDocument();
    for (const name of ["Overview", "Triggers", "Delivery", "Runs", "History"]) expect(screen.getByRole("link", { name })).toBeInTheDocument();
  });

  it("lists the next five fires on the Delivery tab, each with what the policy does", async () => {
    mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="delivery" />, { company: company() });
    const list = await screen.findByTestId("next-fires");
    const items = await within(list).findAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent("Oct 31, 2026, 1:15 PM");
    expect(items[0]).toHaveTextContent("Runs");
    expect(items[1]).toHaveTextContent("Would be skipped if the last one is still open");
  });

  it("sets what the routine does while its last task is open", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="delivery" />, { company: company() });
    await userEvent.selectOptions(await screen.findByLabelText("While the last task is still open"), "queue_one");
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ onOverlap: "queue_one" }));
  });

  it("sets what the routine does with the times it missed", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="delivery" />, { company: company() });
    await userEvent.selectOptions(await screen.findByLabelText("Times it missed while it was off"), "catch_up");
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ onMissed: "catch_up" }));
  });

  it("says a routine with no function never skips for a quiet day", async () => {
    mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="delivery" />, { company: company() });
    expect(await screen.findByText("This routine belongs to no function, so it never skips for this.")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Skip when no task of its function changed since the last run" })).toBeDisabled();
  });

  it("turns on the quiet-day skip for a routine of a function", async () => {
    const calls = mockFetch(routes(routine({ businessFunctionId: ids.task1 })));
    renderWithProviders(<RoutinePage routineId={routineId} section="delivery" />, { company: company() });
    await userEvent.click(await screen.findByRole("switch", { name: "Skip when no task of its function changed since the last run" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ skipWhenQuiet: true }));
  });

  /** The page showed a time in the past as "Scheduled". A routine that missed its time says so. */
  it("says a routine is late, since when, and offers Run now", async () => {
    const calls = mockFetch(routes(routine({ nextDueAt: "2026-10-30T03:02:16.493Z", late: true, lateSince: "2026-10-30T03:02:16.493Z" })));
    renderWithProviders(<RoutinePage routineId={routineId} section="overview" />, { company: company() });
    const late = await screen.findByTestId("routine-late");
    expect(late).toHaveTextContent("Late since Oct 30, 2026, 3:02 AM. The clock did not fire it.");
    expect(late).toHaveClass("text-warning-text");
    expect(screen.queryByText("Scheduled")).not.toBeInTheDocument();
    await userEvent.click(within(late).getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/run"))).toBe(true));
  });

  it("says nothing about lateness for a routine on time", async () => {
    mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="overview" />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Morning standup" })).toBeInTheDocument();
    expect(screen.queryByTestId("routine-late")).not.toBeInTheDocument();
  });

  it("edits the instructions and the task title together", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="overview" />, { company: company() });
    expect(await screen.findByText("Read the board.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Edit instructions" }));
    expect(screen.getByRole("button", { name: "Run now" })).toBeDisabled();
    const field = await screen.findByLabelText("What the agent is asked to do");
    await userEvent.clear(field);
    await userEvent.type(field, "Read the board and post a summary.");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ instructions: "Read the board and post a summary." });
  });

  it("shows each skill the routine can name, checks the routine's skills, and saves a changed list", async () => {
    const teamSkill = skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f50", teamId: teamIds.video, slug: "outline-a-script", name: "outline-a-script", description: "How the team outlines a script." });
    const orgSkill = skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f51", teamId: null, slug: "asking-for-and-doing-a-review", name: "asking-for-and-doing-a-review", description: "How a review is done here." });
    const otherTeam = skill({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f52", teamId: teamIds.marketing, slug: "write-an-ad", name: "write-an-ad", description: "How the other team writes an ad." });
    const current = routine({ businessFunctionId: functionIds.shorts, skills: [{ id: orgSkill.id, slug: orgSkill.slug, name: orgSkill.name, description: orgSkill.description }] });
    const calls = mockFetch(
      routes(current, [
        { path: `${base}/skills`, body: { items: [teamSkill, orgSkill, otherTeam] } },
        { path: `${base}/business-functions`, body: { items: [businessFunction()] } },
      ]),
    );
    renderWithProviders(<RoutinePage routineId={routineId} section="overview" />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Choose skills" }));
    const team = await screen.findByRole("group", { name: "Team skills" });
    const organization = screen.getByRole("group", { name: "Organization skills" });
    expect(within(team).getByRole("checkbox", { name: "outline-a-script" })).not.toBeChecked();
    expect(within(team).getByText("How the team outlines a script.")).toBeInTheDocument();
    expect(within(organization).getByRole("checkbox", { name: "asking-for-and-doing-a-review" })).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "write-an-ad" })).toBeNull();
    await userEvent.click(within(team).getByRole("checkbox", { name: "outline-a-script" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ skills: ["asking-for-and-doing-a-review", "outline-a-script"] }));
  });

  it("reads the installed skill from the overview and picker without changing the draft", async () => {
    const installed = detail();
    const calls = mockFetch(routes(routine({ skills: [installed] }), [
      { path: `${base}/skills`, body: { items: [installed] } },
      { path: `${base}/skills/${installed.id}`, body: installed },
    ]));
    renderWithProviders(<RoutinePage routineId={routineId} section="overview" />, { company: company() });
    const inspect = { name: `Inspect ${installed.name}` };
    await userEvent.click(await screen.findByRole("button", inspect));
    expect(await screen.findByText(/Read the description first\./)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Choose skills" }));
    await userEvent.click(await screen.findByRole("checkbox", { name: installed.name }));
    await userEvent.click(screen.getByRole("button", inspect));
    expect(await screen.findByText(/Read the description first\./)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("checkbox", { name: installed.name })).not.toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", inspect)).toBeVisible();
    expect(calls.some(call => call.method === "PATCH")).toBe(false);
  });

  it("lists the documents of the function with their sizes, checks the routine's documents, and saves a changed list", async () => {
    const guide = documentRow({ id: ids.document, ownerKind: "pipeline", ownerId: pipelineId, key: "style-guide", title: "Style guide", chars: 12000 });
    const facts = documentRow({ id: ids.document2, ownerKind: "pipeline", ownerId: pipelineId, key: "fact-sheet", title: "Fact sheet", chars: 800 });
    const plan = documentRow({ id: ids.revision1, ownerKind: "pipeline", ownerId: pipelineId, key: "plan", title: "Plan" });
    const current = routine({ businessFunctionId: functionIds.shorts, documentIds: [guide.id] });
    const calls = mockFetch(
      routes(current, [
        { path: `${base}/business-functions`, body: { items: [businessFunction({ pipelineId })] } },
        { path: `${base}/documents?ownerKind=pipeline&ownerId=${pipelineId}`, body: { items: [facts, plan, guide] } },
      ]),
    );
    renderWithProviders(<RoutinePage routineId={routineId} section="overview" />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Choose documents" }));
    const search = screen.getByRole("searchbox", { name: "Find a document" });
    await userEvent.type(search, "missing");
    expect(await screen.findByText("No documents match your search.")).toBeVisible();
    await userEvent.clear(search);
    expect(await screen.findByRole("checkbox", { name: "Style guide" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Style guide" })).toHaveAccessibleDescription("12,000 characters");
    expect(screen.getByRole("checkbox", { name: "Fact sheet" })).not.toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Plan" })).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: "Fact sheet" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ documentIds: [guide.id, facts.id] }));
  });

  it("shows no documents block for a routine with no business function", async () => {
    mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="overview" />, { company: company() });
    await screen.findByText("Read the board.");
    expect(screen.queryByRole("button", { name: "Choose documents" })).toBeNull();
  });

  it("says a schedule in words rather than making anybody read cron", async () => {
    mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="triggers" />, { company: company() });
    expect((await screen.findAllByText("Every day")).length).toBeGreaterThan(0);
  });

  /**
   * The secret is shown once, by the request that minted it, and the page says so.
   *
   * It is held in the component and nowhere else: a credential in a query cache or in local storage is a
   * credential kept somewhere nobody chose to put it.
   */
  it("shows a new address's secret once, with the warning that it is the only time", async () => {
    mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="triggers" />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Add a web address that starts it" }));
    expect(await screen.findByTestId("trigger-secret")).toHaveTextContent(SECRET);
    expect(screen.getByText("This is the only time the secret is shown. Copy it now.")).toBeInTheDocument();
  });

  it("shows the address to post to, and no secret, on a trigger that already exists", async () => {
    mockFetch(routes(routine({ triggers: [publicTrigger()] })));
    renderWithProviders(<RoutinePage routineId={routineId} section="triggers" />, { company: company() });
    expect(await screen.findByTestId("trigger-url")).toHaveTextContent("/api/v1/routine-triggers/public/abc123/fire");
    expect(screen.queryByTestId("trigger-secret")).toBeNull();
  });

  it("rotates a secret and shows the new one", async () => {
    const calls = mockFetch(routes(routine({ triggers: [publicTrigger()] })));
    renderWithProviders(<RoutinePage routineId={routineId} section="triggers" />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "New secret" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/rotate-secret"))).toBe(true));
    expect(await screen.findByTestId("trigger-secret")).toHaveTextContent(SECRET);
  });

  /** The "Every 24 hours" box sat under a daily clock and read as part of it. It shows only to add an interval. */
  it("shows the Every box only when a person adds a time", async () => {
    const calls = mockFetch(routes(routine({ triggers: [trigger({ schedule: { kind: "cron", expression: "15 8 * * *", timeZone: "America/Chicago" }, describes: "Every day at 08:15 (America/Chicago)" })] })));
    renderWithProviders(<RoutinePage routineId={routineId} section="triggers" />, { company: company() });
    await screen.findAllByText("Every day at 08:15 (America/Chicago)");
    expect(screen.queryByLabelText("Every")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Add a time" }));
    const every = screen.getByLabelText("Every");
    await userEvent.clear(every);
    await userEvent.type(every, "6");
    await userEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/triggers"))?.body).toEqual({ kind: "schedule", schedule: { kind: "interval", everyMinutes: 360 }, enabled: true }),
    );
  });

  /** A schedule trigger has no secret, so it is not offered one to rotate. */
  it("offers no rotate on a schedule trigger", async () => {
    mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="triggers" />, { company: company() });
    await screen.findAllByText("Every day");
    expect(screen.queryByRole("button", { name: "New secret" })).toBeNull();
  });

  it("tests a trigger without creating anything", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="triggers" />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "Test it" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/test"))).toBe(true));
  });

  it("lists the runs that produced nothing with the sentence saying why", async () => {
    mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="runs" />, { company: company() });
    expect(await screen.findByText("Did nothing")).toBeInTheDocument();
    expect(screen.getByText("The routine is off.")).toBeInTheDocument();
  });

  it("links a run to the task it made", async () => {
    mockFetch(routes(routine(), [{ path: `${base}/routines/${routineId}/runs`, body: { items: [run({ outcome: "materialised", taskId: ids.task1, taskIdentifier: "ACME-1", detail: "" })] } }]));
    renderWithProviders(<RoutinePage routineId={routineId} section="runs" />, { company: company() });
    expect(await screen.findByRole("link", { name: "ACME-1" })).toHaveAttribute("href", "/c/acme/tasks/ACME-1");
  });

  it("lists every version and puts one back", async () => {
    const calls = mockFetch(routes());
    renderWithProviders(<RoutinePage routineId={routineId} section="history" />, { company: company() });
    expect(await screen.findByText("Revision 2")).toBeInTheDocument();
    expect(screen.getByText("Moved it")).toBeInTheDocument();
    const first = screen.getByText("Revision 1").closest("li") as HTMLElement;
    await userEvent.click(within(first).getByRole("button", { name: "Put this back" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/revisions/1/restore"))).toBe(true));
  });
});
