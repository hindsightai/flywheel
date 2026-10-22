import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { InstanceSettingsPage } from "./instance-settings-page";

const GENERAL = { censorUsernameInLogs: false, backupRetention: 14, executionMode: "any" as const };
const EXPERIMENTAL = {
  enableAgentChat: false,
  enableBoardChat: false,
  enableStatusCards: false,
  enableDecisions: false,
  enableRoutines: false,
  enablePipelines: false,
  enableSkills: false,
  enablePlugins: false,
};
const LIFECYCLE = {
  drain: { draining: false, since: null, reason: null, inFlight: 0 },
  runningRuns: 0,
  queuedWakes: 0,
  companies: 1,
  activeAgents: 2,
  quiet: true,
};

/** Overrides first: the mock answers with the first route that matches. */
const routes = (overrides: MockRoute[] = []): MockRoute[] => [
  ...overrides,
  { path: api("/instance/settings/general"), body: GENERAL },
  { path: api("/instance/settings/experimental"), body: EXPERIMENTAL },
  { path: api("/instance/lifecycle"), body: LIFECYCLE },
  { path: api("/instance/database-backups"), body: { items: [] } },
  { path: api("/instance/stacks"), body: { items: [] } },
];

describe("InstanceSettingsPage", () => {
  it("says a restart would lose nothing when nothing is in flight", async () => {
    mockFetch(routes());
    renderWithProviders(<InstanceSettingsPage />);
    expect(await screen.findByText("Nothing is running and nothing is queued. A restart would lose nothing.")).toBeInTheDocument();
  });

  /** The sentence an operator about to restart the box actually needs, which a green dot cannot give them. */
  it("counts what is in flight rather than showing a state", async () => {
    mockFetch(routes([{ path: api("/instance/lifecycle"), body: { ...LIFECYCLE, runningRuns: 3, queuedWakes: 2, quiet: false } }]));
    renderWithProviders(<InstanceSettingsPage />);
    expect(await screen.findByText("3 running, 2 queued. A restart now would interrupt them.")).toBeInTheDocument();
  });

  it("starts a drain with a reason, and offers the way back", async () => {
    const calls = mockFetch(
      routes([{ method: "POST", path: api("/instance/task-drain"), body: { draining: true, since: "2026-10-22T00:00:00.000Z", reason: "upgrading", inFlight: 0 } }]),
    );
    renderWithProviders(<InstanceSettingsPage />);
    await userEvent.type(await screen.findByLabelText("Why"), "upgrading");
    await userEvent.click(screen.getByRole("button", { name: "Start draining" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && (call.body as { reason?: string })?.reason === "upgrading")).toBe(true));
  });

  it("shows the reason while draining, and the control that stops it", async () => {
    mockFetch(routes([{ path: api("/instance/lifecycle"), body: { ...LIFECYCLE, drain: { draining: true, since: "2026-10-22T00:00:00.000Z", reason: "upgrading", inFlight: 1 } } }]));
    renderWithProviders(<InstanceSettingsPage />);
    expect(await screen.findByText("Draining")).toBeInTheDocument();
    expect(screen.getByText("upgrading")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Admit work again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start draining" })).toBeNull();
  });

  it("turns one flag on without touching the others", async () => {
    const calls = mockFetch(routes([{ method: "PATCH", path: api("/instance/settings/experimental"), body: { ...EXPERIMENTAL, enableDecisions: true } }]));
    renderWithProviders(<InstanceSettingsPage />);
    await userEvent.click(await screen.findByRole("switch", { name: "Decision inbox and queues" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    // The patch names exactly the flag that was clicked: a body carrying all eight would erase the rest.
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ enableDecisions: true });
  });

  /** An absent panel reads as a missing feature; an empty one reads as an answer. */
  it("says there are no deployments rather than hiding the section", async () => {
    mockFetch(routes());
    renderWithProviders(<InstanceSettingsPage />);
    expect(await screen.findByText("This instance runs here, and nowhere else.")).toBeInTheDocument();
  });

  it("turns a non-administrator away once, with a sentence, instead of five broken panels", async () => {
    mockFetch(
      routes([{ path: api("/instance/settings/general"), status: 403, body: { error: { code: "missing_capability", message: "no", requestId: "r" } } }]),
    );
    renderWithProviders(<InstanceSettingsPage />);
    expect(await screen.findByText("Instance administrators only")).toBeInTheDocument();
    expect(screen.queryByText("How it runs")).toBeNull();
  });
});
