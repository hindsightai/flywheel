import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RemovalPreview } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { queryKeys } from "@/lib/api/keys";
import { api, company, ids } from "@test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { DeleteDialog } from "../../../src/components/removal/delete-dialog";

const functionId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01";
const teamId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a02";

const preview = (overrides: Partial<RemovalPreview> = {}): RemovalPreview => ({
  name: "Shorts",
  agents: 3,
  openTasks: 2,
  closedTasks: 5,
  routines: 1,
  measures: 0,
  rules: 0,
  documents: 0,
  memoryDocuments: 12,
  toolsToOrganization: [],
  ...overrides,
});

const fnPath = api(`/companies/${ids.company}/business-functions/${functionId}`);

const renderFunction = (routes: MockRoute[]) => {
  const calls = mockFetch(routes);
  const view = renderWithProviders(<DeleteDialog kind="function" id={functionId} name="Shorts" next="/c/acme/teams/video-production" open onOpenChange={() => {}} />, { company: company() });
  return { calls, ...view };
};

beforeEach(() => jest.mocked(useRouter().push).mockClear());

describe("DeleteDialog", () => {
  it("names each count above zero in a sentence, and the memory documents that go", async () => {
    renderFunction([{ path: `${fnPath}/removal`, body: preview() }]);
    const counts = await screen.findByTestId("delete-counts");
    expect(counts).toHaveTextContent("3 agents stop and retire.");
    expect(counts).toHaveTextContent("2 open tasks are cancelled.");
    expect(counts).toHaveTextContent("1 routine is deleted.");
    expect(counts).toHaveTextContent("12 memory documents are deleted, with what the function learned from them.");
    expect(counts).toHaveTextContent("5 closed tasks and the run history stay.");
    expect(counts).not.toHaveTextContent(/measure|rule is|rules are|documents of its stages/);
  });

  it("keeps the button off until the typed name matches, then deletes once and goes to the next page", async () => {
    const { calls, client } = renderFunction([
      { path: `${fnPath}/removal`, body: preview() },
      { method: "DELETE", path: fnPath },
    ]);
    const refresh = jest.spyOn(client, "invalidateQueries");
    const button = await screen.findByRole("button", { name: "Delete Shorts" });
    await screen.findByTestId("delete-counts");
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Type Shorts to confirm"), "Short");
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Type Shorts to confirm"), "s");
    expect(button).toBeEnabled();
    await userEvent.click(button);
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/teams/video-production"));
    expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(1);
    // The organization prefix holds the teams, the functions and the tasks, so the sidebar drops the deleted thing.
    expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.company(ids.company) });
  });

  it("shows the name to type in a code box, with a button that copies it", async () => {
    renderFunction([{ path: `${fnPath}/removal`, body: preview() }]);
    await screen.findByTestId("delete-counts");
    expect(screen.getByText("Shorts", { selector: "code" })).toBeInTheDocument();
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await userEvent.click(screen.getByRole("button", { name: "Copy Shorts" }));
    expect(writeText).toHaveBeenCalledWith("Shorts");
  });

  it("shows the server's sentence when the delete fails and stays open, so the person can delete again", async () => {
    const { calls } = renderFunction([
      { path: `${fnPath}/removal`, body: preview() },
      { method: "DELETE", path: fnPath, status: 409, body: apiError("conflict", "A run of this work is still stopping. Delete again in a minute.") },
    ]);
    await screen.findByTestId("delete-counts");
    await userEvent.type(screen.getByLabelText("Type Shorts to confirm"), "Shorts");
    await userEvent.click(screen.getByRole("button", { name: "Delete Shorts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A run of this work is still stopping. Delete again in a minute.");
    expect(screen.getByTestId("delete-dialog")).toBeInTheDocument();
    expect(useRouter().push).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Delete Shorts" }));
    await waitFor(() => expect(calls.filter((call) => call.method === "DELETE")).toHaveLength(2));
  });

  it("deletes a team with the team route and names the tools that go to the organization", async () => {
    const teamPath = api(`/companies/${ids.company}/teams/${teamId}`);
    const calls = mockFetch([
      { path: `${teamPath}/removal`, body: preview({ name: "Video Production", memoryDocuments: 1, toolsToOrganization: ["Slack"] }) },
      { method: "DELETE", path: teamPath },
    ]);
    renderWithProviders(<DeleteDialog kind="team" id={teamId} name="Video Production" next="/c/acme/overview" open onOpenChange={() => {}} />, { company: company() });
    const counts = await screen.findByTestId("delete-counts");
    expect(counts).toHaveTextContent("1 memory document is deleted, with what the team learned from it.");
    expect(counts).toHaveTextContent("Only this team can use Slack. After the delete, the whole organization can use it.");
    await userEvent.type(screen.getByLabelText("Type Video Production to confirm"), "Video Production");
    await userEvent.click(screen.getByRole("button", { name: "Delete Video Production" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/overview"));
    expect(calls.find((call) => call.method === "DELETE")?.url).toBe(teamPath);
  });
});
