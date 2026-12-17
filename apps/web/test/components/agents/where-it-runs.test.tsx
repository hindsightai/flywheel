import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { agent, api, company, environment, environmentCapabilities, harnessList, ids, probeResult } from "@test/fixtures";
import { expectNoHorizontalOverflow } from "@test/helpers";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { WhereItRuns } from "../../../src/components/agents/where-it-runs";

const co = company();
const base = api(`/companies/${co.id}`);

/** The `Local` row every company has, and a sandbox somebody added. */
const local = environment();
const cloud = environment({ id: ids.environment2, name: "Cloud", driver: "sandbox", provider: "modal", isDefault: false, lastProbe: probeResult() });

const routes = (items = [local, cloud], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/environments`, body: { items } },
  { path: `${base}/environments/capabilities`, body: environmentCapabilities() },
  { path: new RegExp(`^${api("/instance/harnesses")}`), body: harnessList() },
];

/** `agent(…)` from the web fixtures; `anAgent` is the server family's naming and does not exist here. */
const claudeAgent = () => agent({ harness: { kind: "claude_local", config: {} } });
const processAgent = (over = {}) => agent({ harness: { kind: "process", config: { command: "true" } }, ...over });

describe("WhereItRuns", () => {
  it("offers the environments this agent's coding tool can actually use, and says why the others are not there", async () => {
    mockFetch(routes());
    renderWithProviders(<WhereItRuns agent={claudeAgent()} />, { company: co });
    // `claude_local` declares `local` only in P4a — the agent-runtime images that would put `claude` on a
    // sandbox's PATH are P4b — so the sandbox is not offered, and the sentence says so rather than leaving a gap.
    expect(await screen.findByText("Claude Code runs on this machine for now.")).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText("Where it runs"));
    expect(screen.getByRole("option", { name: "Local" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Cloud" })).not.toBeInTheDocument();
  });

  it("shows the effective local placement for a harness that cannot inherit the remote default", async () => {
    mockFetch(routes([{ ...local, isDefault: false }, { ...cloud, isDefault: true }]));
    renderWithProviders(<WhereItRuns agent={claudeAgent()} />, { company: co });
    expect(await screen.findByText("Automatic (Local)")).toBeInTheDocument();
    expect(screen.queryByText("Answered")).not.toBeInTheDocument();
  });

  it("a process agent is offered every environment", async () => {
    const calls = mockFetch(routes([local, cloud], [{ method: "PATCH", path: `${base}/agents/${ids.cmo}`, body: () => processAgent({ environmentId: ids.environment2 }) }]));
    renderWithProviders(<WhereItRuns agent={processAgent()} />, { company: co });
    await screen.findByText("Organization default (Local)");
    await userEvent.click(screen.getByLabelText("Where it runs"));
    expect(screen.getByRole("option", { name: "Local" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Cloud" })).toBeInTheDocument();
    // A command is a command anywhere there is a shell, so nothing is hidden and nothing is explained away.
    expect(screen.queryByText("Command runs on this machine for now.")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("option", { name: "Cloud" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Where it runs is saved"));
    expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ environmentId: ids.environment2 });
  });

  it("the default option names the company default rather than saying `none`", async () => {
    mockFetch(routes());
    renderWithProviders(<WhereItRuns agent={agent()} />, { company: co });
    expect(await screen.findByText("Organization default (Local)")).toBeInTheDocument();
    // "None" would read as "nowhere". An agent with no environment of its own runs in the company's default.
    expect(screen.queryByText("None")).not.toBeInTheDocument();
    // And the machine the server runs on has no probe to report, so the line is not there at all.
    expect(screen.queryByText("Not tested yet")).not.toBeInTheDocument();
  });

  it("shows the environment's last probe beside the choice, so a broken place is visible before a run fails", async () => {
    const broken = environment({ ...cloud, lastProbe: probeResult({ ok: false, code: "environments.probe.failed" }) });
    mockFetch(routes([local, broken]));
    const { unmount } = renderWithProviders(<WhereItRuns agent={processAgent({ environmentId: ids.environment2 })} />, { company: co });
    expect(await screen.findByText("Did not answer")).toBeInTheDocument();
    unmount();

    // A place nobody has tested says so rather than looking fine — and one somebody has since disabled still
    // reads, because where this agent runs is a fact about it and a blank control would hide it.
    mockFetch(routes([local, environment({ ...cloud, lastProbe: null, status: "disabled" })]));
    renderWithProviders(<WhereItRuns agent={processAgent({ environmentId: ids.environment2 })} />, { company: co });
    expect(await screen.findByText("Not tested yet")).toBeInTheDocument();
    expect(screen.getByLabelText("Where it runs")).toHaveTextContent("Cloud");
  });

  it("does not scroll sideways at phone width and adds no gradient button", async () => {
    mockFetch(routes());
    await expectNoHorizontalOverflow(<WhereItRuns agent={claudeAgent()} />, { company: co, settled: "Claude Code runs on this machine for now." });
    // One gradient button per view, and it belongs to the view's primary action. Choosing a place is not one.
    expect(document.querySelectorAll("button.bg-primary-gradient")).toHaveLength(0);
  });
});
