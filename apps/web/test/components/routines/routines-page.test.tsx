import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Routine, RoutineRun, RoutineTrigger } from "@hindsight-os/shared";
import { api, company, ids } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { RoutinesPage } from "../../../src/components/routines/routines-page";

const base = api(`/companies/${ids.company}`);
const routineId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f40";

const trigger = (overrides: Partial<RoutineTrigger> = {}): RoutineTrigger => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f41",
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

const run = (overrides: Partial<RoutineRun> = {}): RoutineRun => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e5f42",
  routineId,
  routineName: "Morning standup",
  triggerId: null,
  trigger: "schedule",
  outcome: "materialised",
  taskId: ids.task1,
  taskIdentifier: "ACME-1",
  taskStatus: "todo",
  summary: null,
  detail: "",
  startedBy: null,
  createdAt: "2026-10-22T09:00:00.000Z",
  ...overrides,
});

const routine = (overrides: Partial<Routine> = {}): Routine => ({
  id: routineId,
  documentIds: [],
  name: "Morning standup",
  description: "",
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
  lastRun: run(),
  nextDueAt: "2026-10-23T09:00:00.000Z",
  late: false,
  lateSince: null,
  revisionCount: 1,
  createdBy: null,
  createdAt: "2026-10-22T00:00:00.000Z",
  updatedAt: "2026-10-22T00:00:00.000Z",
  ...overrides,
});

const routes = (items: Routine[], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/routines`, body: { items } },
  { path: `${base}/agents`, body: { items: [] } },
  { method: "POST" as const, path: `${base}/routines`, status: 201, body: { ...routine(), secret: null } },
  { method: "POST" as const, path: new RegExp("/routines/[0-9a-f-]+/run$"), status: 200, body: { run: run() } },
  { method: "PATCH" as const, path: new RegExp("/routines/[0-9a-f-]+$"), status: 200, body: routine({ enabled: false }) },
];

describe("RoutinesPage", () => {
  /**
   * The row is built to be scanned. Who owns it, when it last ran and how that went, and when it next will:
   * "did the standup go out this morning" is the question the list is opened for.
   */
  it("shows the owner, the last run with its outcome, and the next due time", async () => {
    mockFetch(routes([routine()]));
    renderWithProviders(<RoutinesPage />, { company: company() });
    const row = await screen.findByTestId(`routine-${routineId}`);
    expect(within(row).getByText("Morning standup")).toBeInTheDocument();
    expect(within(row).getByText(/Wren Ito/)).toBeInTheDocument();
    expect(within(row).getByTestId("routine-last-run")).toHaveTextContent("Made a task");
    expect(within(row).getByText(/Next/)).toBeInTheDocument();
  });

  /** "Next · 1d" gave no time of day. The row names the day and the time in the zone the schedule keeps. */
  it("shows the next run as a day and a time in the routine's time zone", async () => {
    const cron = trigger({ schedule: { kind: "cron", expression: "15 8 * * *", timeZone: "America/Chicago" }, describes: "Every day at 08:15", nextDueAt: "2026-10-30T13:15:00.000Z" });
    mockFetch(routes([routine({ triggers: [cron], nextDueAt: "2026-10-30T13:15:00.000Z" })]));
    renderWithProviders(<RoutinesPage />, { company: company() });
    const row = await screen.findByTestId(`routine-${routineId}`);
    expect(within(row).getByTestId("routine-next-run")).toHaveTextContent("Fri 08:15 CT");
  });

  it("shows Late for a routine that missed its time", async () => {
    mockFetch(routes([routine({ nextDueAt: "2026-10-30T03:02:16.493Z", late: true, lateSince: "2026-10-30T03:02:16.493Z" })]));
    renderWithProviders(<RoutinesPage />, { company: company() });
    const row = await screen.findByTestId(`routine-${routineId}`);
    expect(within(row).getByTestId("routine-next-run")).toHaveTextContent(/^Late$/);
  });

  /** A fire that did nothing still has to read as something, or the list says "nothing happened" twice. */
  it("says what a routine that has never run has not done", async () => {
    mockFetch(routes([routine({ lastRun: null, nextDueAt: null, triggers: [] })]));
    renderWithProviders(<RoutinesPage />, { company: company() });
    const row = await screen.findByTestId(`routine-${routineId}`);
    expect(within(row).getByTestId("routine-last-run")).toHaveTextContent("Never run");
    expect(within(row).getByText("Not scheduled")).toBeInTheDocument();
  });

  it("says there are none rather than showing an empty list", async () => {
    mockFetch(routes([]));
    renderWithProviders(<RoutinesPage />, { company: company() });
    expect(await screen.findByText("No routines yet.")).toBeInTheDocument();
  });

  /** Off is a state, not a deletion: stopping one for now is the common act. */
  it("turns a routine off from the row", async () => {
    const calls = mockFetch(routes([routine()]));
    renderWithProviders(<RoutinesPage />, { company: company() });
    const row = await screen.findByTestId(`routine-${routineId}`);
    await userEvent.click(within(row).getByLabelText("Off"));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ enabled: false });
  });

  it("runs one now from the row", async () => {
    const calls = mockFetch(routes([routine()]));
    renderWithProviders(<RoutinesPage />, { company: company() });
    const row = await screen.findByTestId(`routine-${routineId}`);
    await userEvent.click(within(row).getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/run"))).toBe(true));
  });

  it("creates one with its first schedule, in hours", async () => {
    const calls = mockFetch(routes([]));
    renderWithProviders(<RoutinesPage />, { company: company() });
    await userEvent.click(await screen.findByRole("button", { name: "New routine" }));
    // The hint names the placeholders literally; braces in a message are variables to the formatter unless quoted.
    expect(screen.getByText("{date}, {time} and {name} are filled in, so a month of runs is not one repeated line.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Name"), "Morning standup");
    await userEvent.type(screen.getByLabelText("Task title"), "Standup for {{date}");
    await userEvent.click(screen.getByRole("button", { name: "Create routine" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    const sent = calls.find((call) => call.method === "POST")?.body as { name: string; trigger: { schedule: { everyMinutes: number } } };
    expect(sent.name).toBe("Morning standup");
    // 24 hours, as minutes: the contract is minutes and the form is hours, because nobody thinks in 1440.
    expect(sent.trigger.schedule.everyMinutes).toBe(1440);
  });
});
