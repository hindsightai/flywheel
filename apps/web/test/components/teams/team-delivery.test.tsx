import type { ChatEndpoint } from "@hindsight-os/shared";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids } from "@test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { businessFunction } from "@/components/teams/test-fixtures";
import { TeamDelivery } from "../../../src/components/teams/team-delivery";

const fn = businessFunction({ solutionKey: "" });
const endpointId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b01";
const deliveriesPath = api(`/companies/${ids.company}/business-functions/${fn.id}/deliveries`);
const endpointsPath = api(`/companies/${ids.company}/chat/endpoints`);
const repositoriesPath = api(`/companies/${ids.company}/chat/endpoints/${endpointId}/repositories`);
const repositoryRow = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b02", owner: "acme", name: "site", defaultBranch: "main" };
const endpointRow = (over: Partial<ChatEndpoint> = {}): ChatEndpoint => ({
  id: endpointId,
  provider: "github",
  publicId: "abc123",
  inboundUrl: "https://hos.example/api/v1/chat/slack/events/abc123",
  status: "active",
  agentId: ids.cmo,
  agentName: "Ada",
  connectionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b03",
  providerAccountId: "T_WORKSPACE",
  providerAccountLabel: "Acme",
  botExternalId: "U_BOT",
  botDisplayName: "Acme",
  botTokenSecretKey: "SLACK_BOT_TOKEN_ABC123",
  signingSecretKey: "SLACK_SIGNING_SECRET_ABC123",
  appPrivateKeySecretKey: null,
  providerAppId: null,
  repositorySelection: null,
  capabilities: { threads: true, directMessages: true, messageEdits: false, reactions: false, files: false },
  allowDirectMessages: true,
  requireAtMention: true,
  allowGroupChats: false,
  allowUnlinkedPeople: false,
  concurrencyPolicy: "queue",
  messageCode: "listening",
  messageParams: {},
  lastEventAt: null,
  createdAt: "2026-10-21T10:00:00.000Z",
  updatedAt: "2026-10-21T10:00:00.000Z",
  ...over,
});
const endpoint = endpointRow();

const show = (routes: MockRoute[]) => {
  const calls = mockFetch(routes);
  renderWithProviders(<TeamDelivery functions={[fn]} leadAgentId={ids.cmo} />, { company: company() });
  return calls;
};

describe("TeamDelivery", () => {
  it("lists the App's repositories, and a pick sends the owner and the name", async () => {
    const calls = show([
      { path: deliveriesPath, body: { items: [] } },
      { path: endpointsPath, body: { items: [endpoint] } },
      { path: repositoriesPath, body: { selection: "selected", items: [{ fullName: "acme/site", private: true }, { fullName: "acme/blog", private: false }] } },
      { method: "PUT", path: `${deliveriesPath}/repository/repository`, body: { delivery: { deliveryKey: "repository", kind: "code", repository: repositoryRow, protected: true }, engineerAgentId: null, protected: true, changed: true } },
    ]);
    await userEvent.click(await screen.findByRole("combobox", { name: "Repository" }));
    // A rule decides whether a person approves the page and the merge. The person can remove it.
    expect(screen.getByText(/The rules decide whether a person approves the finished page and the merge\./)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("option", { name: "acme/site (Private)" }));
    await userEvent.click(screen.getByRole("button", { name: "Deliver to this repository" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ endpointId, owner: "acme", name: "site" }));
  });

  it("with no App says why the App is needed, and offers its install", async () => {
    const calls = show([
      { path: deliveriesPath, body: { items: [] } },
      { path: endpointsPath, body: { items: [] } },
      { method: "POST", path: `${endpointsPath}/github/install`, status: 200, body: { endpointId, registrationUrl: "https://hos.example.test/api/v1/chat/github/register/abc" } },
    ]);
    expect(await screen.findByText(/needs a GitHub App/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Name of the App on GitHub"), "Acme site");
    await userEvent.type(screen.getByLabelText("GitHub organization"), "acme");
    await userEvent.click(screen.getByRole("button", { name: "Create the GitHub App" }));
    const open = await screen.findByRole("link", { name: "Continue on GitHub" });
    expect(open).toHaveAttribute("href", "https://hos.example.test/api/v1/chat/github/register/abc");
    expect(open).toHaveAttribute("target", "_blank");
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ agentId: ids.cmo, appName: "Acme site", organization: "acme" });
  });

  it("an App with old permissions shows the server's sentence, which says what to accept on GitHub", async () => {
    show([
      { path: deliveriesPath, body: { items: [] } },
      { path: endpointsPath, body: { items: [endpoint] } },
      { path: repositoriesPath, body: { selection: "selected", items: [{ fullName: "acme/site", private: true }] } },
      { method: "PUT", path: `${deliveriesPath}/repository/repository`, status: 409, body: apiError("conflict", "The GitHub App cannot change code yet. On GitHub, open the App's settings and give it Contents read and write.") },
    ]);
    await userEvent.click(await screen.findByRole("combobox", { name: "Repository" }));
    await userEvent.click(await screen.findByRole("option", { name: "acme/site (Private)" }));
    await userEvent.click(screen.getByRole("button", { name: "Deliver to this repository" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Contents read and write");
  });

  it("with no protection rule shows the sentence, and the delivery stands", async () => {
    show([
      { path: deliveriesPath, body: { items: [{ deliveryKey: "repository", kind: "code", repository: repositoryRow, protected: false }] } },
      { path: endpointsPath, body: { items: [endpoint] } },
    ]);
    expect(await screen.findByText("Anyone with write access can change main. Add a protection rule on GitHub.")).toBeInTheDocument();
    expect(screen.getByText(/This team delivers to acme\/site/)).toBeInTheDocument();
  });

  it("with a protection rule, or when GitHub did not answer, shows no warning", async () => {
    show([
      { path: deliveriesPath, body: { items: [{ deliveryKey: "repository", kind: "code", repository: repositoryRow, protected: null }] } },
      { path: endpointsPath, body: { items: [endpoint] } },
    ]);
    await screen.findByText(/This team delivers to acme\/site/);
    expect(screen.queryByText(/Anyone with write access/)).toBeNull();
  });

  it("a function whose entry takes no repository draws nothing", async () => {
    const entry = businessFunction({ solutionKey: "no-code-entry" });
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${entry.id}/deliveries`), body: { items: [] } },
      { path: api("/solutions/no-code-entry"), body: {} },
      { path: endpointsPath, body: { items: [] } },
    ]);
    renderWithProviders(<TeamDelivery functions={[entry]} leadAgentId={ids.cmo} />, { company: company() });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(/needs a GitHub App/)).toBeNull();
  });
});
