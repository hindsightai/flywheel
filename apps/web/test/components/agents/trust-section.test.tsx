import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { AgentTrust } from "@hindsight-os/shared";
import { agentTrust, api, company, ids, project, secretDetail, secretList } from "@test/fixtures";
import { failingFetch, mockFetch, pendingFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { TrustSection } from "../../../src/components/agents/trust-section";

const co = company();
const base = api(`/companies/${co.id}`);
const trustPath = `${base}/agents/${ids.writer}/trust`;

const routes = (trust = agentTrust()): MockRoute[] => [
  { path: trustPath, body: trust },
  { path: `${base}/projects`, body: { items: [project()] } },
];

const open = () => renderWithProviders(<TrustSection companyId={co.id} agentId={ids.writer} />, { company: co });

describe("TrustSection", () => {
  it("shows the two presets with the stored one chosen, and what the agent may do as badges rather than a checklist", async () => {
    mockFetch(routes());
    open();
    expect(await screen.findByRole("radio", { name: /Standard/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Under review/ })).not.toBeChecked();
    expect(screen.getByText("Standard: works across the organization.")).toBeInTheDocument();
    expect(screen.getByText("Under review — works only where you say, and what it writes waits for you.")).toBeInTheDocument();
    // Claims follow from the preset; they are never a list of boxes for the operator to tick.
    expect(screen.getByText("See the tasks")).toBeInTheDocument();
    expect(screen.getByText("Ask for approval")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("reveals the boundary only under review, and will not save until the agent has somewhere to work", async () => {
    const user = userEvent.setup();
    mockFetch(routes());
    open();
    await screen.findByRole("radio", { name: /Standard/ });
    expect(screen.queryByRole("combobox", { name: "Project" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /Under review/ }));
    expect(screen.getByRole("combobox", { name: "Project" })).toBeInTheDocument();
    expect(screen.getByLabelText("Task")).toBeInTheDocument();
    // The 400 the server would answer for a reviewed agent with no boundary never happens: the button waits instead.
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();

    await user.click(screen.getByRole("combobox", { name: "Project" }));
    await user.click(await screen.findByRole("option", { name: "Operations" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
  });

  it("saves the preset, the boundary, and who may assign work to the agent", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      ...routes(),
      { method: "PATCH", path: trustPath, body: (body: unknown) => agentTrust({ ...(body as Record<string, unknown>), preset: "low_trust_review", effectiveClaims: [] }) },
    ]);
    open();
    await screen.findByRole("radio", { name: /Standard/ });
    await user.click(screen.getByRole("radio", { name: /Under review/ }));
    await user.click(screen.getByRole("combobox", { name: "Project" }));
    await user.click(await screen.findByRole("option", { name: "Operations" }));
    await user.click(screen.getByRole("switch", { name: "Only its manager assigns work to it" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Trust saved"));
    const patch = calls.find((c) => c.method === "PATCH")?.body as { preset: string; boundary: { projectIds: string[]; taskIds: string[] }; assignment: { blockAssignment: boolean } };
    expect(patch.preset).toBe("low_trust_review");
    expect(patch.boundary.projectIds).toEqual([ids.project]);
    expect(patch.assignment.blockAssignment).toBe(true);
    await waitFor(() => expect(screen.getByRole("radio", { name: /Under review/ })).toBeChecked());
  });

  it("shows Can assign tasks: Off for a role that never delegates, and turning it on saves at once", async () => {
    const user = userEvent.setup();
    const off = agentTrust({ canAssignTasks: false, revokedClaims: ["delegation:tasks:create", "delegation:tasks:assign", "delegation:agents:create"] });
    const calls = mockFetch([...routes(off), { method: "PATCH", path: trustPath, body: agentTrust({ canAssignTasks: true }) }]);
    open();
    const toggle = await screen.findByRole("switch", { name: "Can assign tasks" });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText("Off")).toBeInTheDocument();
    await user.click(toggle);
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ canAssignTasks: true }));
    expect(toast.success).toHaveBeenCalledWith("Saved. Its next run can assign tasks.");
  });

  it("shows a skeleton while loading and the error state when the API is down", async () => {
    pendingFetch();
    const { unmount } = open();
    expect(screen.getByTestId("card-skeleton")).toBeInTheDocument();
    unmount();

    failingFetch();
    open();
    expect(await screen.findByText("The API is unreachable. Start it with pnpm dev.")).toBeInTheDocument();
  });

  // --- P5a: the two controls the reviewed boundary never had, and the Save gate that kept them unsaveable ---

  it("a reviewed agent's tool classes and credentials can both be chosen, and Save is reachable with only those", async () => {
    const user = userEvent.setup();
    const reviewed = agentTrust({ preset: "low_trust_review", boundary: { allowedToolClasses: [], projectIds: [], taskIds: [], allowedSecretBindings: [] } });
    const calls = mockFetch([
      { path: trustPath, body: reviewed },
      { path: `${base}/projects`, body: { items: [project()] } },
      { path: `${base}/secrets`, body: secretList([secretDetail({ key: "NOTION_TOKEN" })]) },
      { method: "PATCH", path: trustPath, status: 200, body: (b: unknown) => agentTrust({ preset: "low_trust_review", boundary: (b as { boundary: AgentTrust["boundary"] }).boundary }) },
    ]);
    open();
    // Neither control existed before P5a: `allowedToolClasses` was stored, unread and uneditable, and a boundary
    // whose only content was tool classes or secret keys could not be saved at all.
    await user.click(await screen.findByLabelText("Tools this agent may use"));
    await user.click(await screen.findByRole("option", { name: "Read a repository" }));
    await user.click(screen.getByLabelText("Credentials this agent may use"));
    await user.click(await screen.findByRole("option", { name: "NOTION_TOKEN" }));
    const save = screen.getByRole("button", { name: "Save" });
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Trust saved"));
    const patched = calls.find((c) => c.method === "PATCH")?.body as { boundary: { allowedToolClasses: string[]; allowedSecretBindings: string[] } };
    expect(patched.boundary.allowedToolClasses).toEqual(["git.read"]);
    expect(patched.boundary.allowedSecretBindings).toEqual(["NOTION_TOKEN"]);
    expect(await screen.findByText("NOTION_TOKEN")).toBeInTheDocument();
  });

  it("neither control is shown for a standard agent", async () => {
    mockFetch(routes());
    open();
    await screen.findByText("Standard: works across the organization.");
    expect(screen.queryByLabelText("Tools this agent may use")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Credentials this agent may use")).not.toBeInTheDocument();
  });
});
