import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { CustomMcpSetup } from "@/components/connectors/custom-mcp-dialog";

it("previews tools and requires explicit sharing before adding the account", async () => {
  const base = api(`/companies/${ids.company}/connectors/custom-mcp/drafts`);
  const calls = mockFetch([
    { method: "POST", path: base, body: { draftId: ids.connection, origin: "https://ledger.example", callbackUrl: "https://os.example/callback" } },
    { method: "POST", path: base + "/" + ids.connection + "/probe", body: { status: "discovered", tools: [{ name: "read_ledger", description: "Read totals" }] } },
    { method: "POST", path: base + "/" + ids.connection + "/save", body: { connectionId: ids.connection } },
  ]);
  const user = userEvent.setup();
  renderWithProviders(<CustomMcpSetup companyId={ids.company} />, { company: company() });
  await user.click(screen.getByRole("button", { name: "Add custom connection" }));
  await user.type(screen.getByRole("textbox", { name: "MCP server URL" }), "https://ledger.example/mcp");
  await user.click(screen.getByRole("button", { name: "Check server" }));
  expect(await screen.findByRole("checkbox", { name: /read_ledger/ })).toBeChecked();
  const save = screen.getByRole("button", { name: "Add connection" });
  expect(save).toBeDisabled();
  await user.click(screen.getByRole("checkbox", { name: /share this account/i }));
  expect(save).toBeDisabled();
  await user.type(screen.getByLabelText("Account name"), "West branch purchasing");
  await user.click(screen.getByRole("checkbox", { name: /share this account/i }));
  await user.click(save);
  expect(await screen.findByRole("status")).toHaveTextContent("Connection added");
  expect(calls.find(call => call.url.endsWith("/save"))?.body).toMatchObject({ operations: ["read_ledger"], confirmShared: true });
});

it("keeps a header key out of the address and discards the draft on cancellation", async () => {
  const base = api(`/companies/${ids.company}/connectors/custom-mcp/drafts`);
  const draft = base + "/" + ids.connection;
  const calls = mockFetch([
    { method: "POST", path: base, body: { draftId: ids.connection, origin: "https://archive.example", callbackUrl: "https://os.example/callback" } },
    { method: "POST", path: draft + "/probe", body: { status: "credentials_required", tools: [] } },
    { method: "DELETE", path: draft, status: 204 },
  ]);
  const user = userEvent.setup();
  renderWithProviders(<CustomMcpSetup companyId={ids.company} accessRequest={{ requestId: ids.accessRequest, expectedAttemptId: ids.task1 }} />, { company: company() });
  await user.click(screen.getByRole("button", { name: "Add custom connection" }));
  await user.type(screen.getByLabelText("MCP server URL"), "https://archive.example/key-path");
  await user.click(screen.getByRole("button", { name: "Check server" }));
  await user.selectOptions(await screen.findByLabelText("Authentication"), "header");
  await user.type(screen.getByLabelText("Header name"), "X-Api-Key");
  await user.type(screen.getByLabelText("Credential value"), "example-key");
  await user.click(screen.getByRole("button", { name: "Check server" }));
  expect(calls.filter(c => c.url.endsWith("/probe")).at(-1)?.body).toEqual({ credential: { kind: "header", headerName: "X-Api-Key", value: "example-key" } });
  expect(calls.find(c => c.url.endsWith("/drafts"))?.body).toMatchObject({ accessRequest: { requestId: ids.accessRequest, expectedAttemptId: ids.task1 } });
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(calls.some(c => c.method === "DELETE" && c.url.endsWith(ids.connection))).toBe(true);
  expect(calls.some(c => c.url.includes("example-key"))).toBe(false);
});

it("identifies the sign-in provider and scopes before starting consent", async () => {
  const base = api(`/companies/${ids.company}/connectors/custom-mcp/drafts`);
  const draft = base + "/" + ids.connection;
  const calls = mockFetch([
    { method: "POST", path: base, body: { draftId: ids.connection, origin: "https://ledger.example", callbackUrl: "https://os.example/callback" } },
    { method: "POST", path: draft + "/probe", body: { status: "oauth_offered", tools: [], issuerOrigin: "https://login.example", scopes: ["ledger.read"], requiresPublicResourceConfirmation: true } },
    { method: "POST", path: draft + "/oauth", body: { authorizationUrl: "https://login.example/authorize" } },
  ]);
  const user = userEvent.setup();
  renderWithProviders(<CustomMcpSetup companyId={ids.company} />, { company: company() });
  await user.click(screen.getByRole("button", { name: "Add custom connection" }));
  await user.type(screen.getByLabelText("MCP server URL"), "https://ledger.example/mcp");
  await user.click(screen.getByRole("button", { name: "Check server" }));
  expect(await screen.findByText(/ledger.read/)).toBeVisible();
  const signIn = screen.getByRole("button", { name: "Sign in with login.example" });
  expect(signIn).toBeDisabled();
  await user.click(screen.getByText("Use a registered OAuth client"));
  expect(screen.getByText(/https:\/\/os.example\/callback/)).toBeVisible();
  await user.type(screen.getByLabelText("Client ID"), "ledger-client");
  await user.click(screen.getByRole("checkbox", { name: /contains no secret/ }));
  await user.click(signIn);
  expect(await screen.findByRole("link", { name: "Open provider sign-in" })).toHaveAttribute("href", "https://login.example/authorize");
  expect(calls.find(call => call.url.endsWith("/oauth"))?.body).toMatchObject({ clientId: "ledger-client", confirmPublicResource: true });
});

it("connects the supplied Hindsight bank from a request with an existing organization key", async () => {
  const base = api(`/companies/${ids.company}/connectors/custom-mcp/drafts`);
  const calls = mockFetch([
    { method: "GET", path: api("/me"), body: me() },
    { method: "GET", path: api(`/companies/${ids.company}/secrets`), body: { items: [] } },
    { method: "POST", path: base, body: { draftId: ids.connection, origin: "https://dev.example", callbackUrl: "https://os.example/callback" } },
    { method: "POST", path: base + "/" + ids.connection + "/probe", body: { status: "discovered", tools: [{ name: "recall", description: "Search" }] } },
    { method: "POST", path: base + "/" + ids.connection + "/save", body: { connectionId: ids.connection } },
  ]);
  const user = userEvent.setup();
  renderWithProviders(<CustomMcpSetup companyId={ids.company} requestingTeamId={ids.other} initialBank="coding-agent::test"
    bankSetup={{ endpoint: "https://dev.example", secretKey: "DEV_BANK_KEY" }} accessRequest={{ requestId: ids.accessRequest, expectedAttemptId: ids.task1 }} />, { company: company() });
  await user.click(screen.getByRole("button", { name: "Add custom connection" }));
  expect(screen.getByLabelText("Hindsight API base URL")).toHaveValue("https://dev.example");
  expect(screen.getByLabelText("Bank ID")).toHaveValue("coding-agent::test");
  await user.click(screen.getByRole("button", { name: "Check server" }));
  expect(await screen.findByRole("checkbox", { name: /recall/ })).toBeChecked();
  expect(calls.find(c => c.url.endsWith("/probe"))?.body).toEqual({ credential: { kind: "saved_bearer", key: "DEV_BANK_KEY" } });
  await user.click(screen.getByRole("checkbox", { name: "Allow the requesting team to read this bank" }));
  await user.click(screen.getByRole("button", { name: "Add connection" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Connection added");
  expect(calls.find(c => c.url.endsWith("/save"))?.body).toMatchObject({ requestingTeamId: ids.other, operations: ["recall"] });
});
