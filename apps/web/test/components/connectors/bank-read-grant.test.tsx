import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { accessRequest, api, company, ids, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { BankReadGrant } from "@/components/connectors/bank-read-grant";

it("uses one team grant to check the supplied bank and bind its saved key", async () => {
  const drafts = api(`/companies/${ids.company}/connectors/custom-mcp/drafts`);
  const path = drafts + "/" + ids.connection;
  const calls = mockFetch([
    { method: "GET", path: api("/me"), body: me() },
    { method: "POST", path: drafts, body: { draftId: ids.connection, origin: "https://dev.example", callbackUrl: "https://os.example/callback" } },
    { method: "POST", path: path + "/probe", body: { status: "discovered", tools: [{ name: "recall", description: "Search" }] } },
    { method: "POST", path: path + "/save", body: { connectionId: ids.connection } },
    { method: "DELETE", path, status: 204 },
  ]);
  const request = accessRequest({ id: ids.accessRequest, expectedAttemptId: ids.task1, teamId: ids.other,
    target: { resourceId: "research", name: "Research" }, bankSetup: { endpoint: "https://dev.example", secretKey: "BANK_API_KEY", sourceMessageId: ids.task1 } });
  renderWithProviders(<BankReadGrant companyId={ids.company} request={request} />, { company: company() });
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/research question/i), "Find our prior supplier decisions.");
  await user.click(screen.getByRole("button", { name: "Allow team to read bank" }));
  await waitFor(() => expect(calls.find(c => c.url.endsWith("/save"))?.body).toMatchObject({ operations: ["recall"], requestingTeamId: ids.other,
    researchQuestion: "Find our prior supplier decisions." }));
  expect(calls.find(c => c.url.endsWith("/probe"))?.body).toEqual({ credential: { kind: "saved_bearer", key: "BANK_API_KEY" } });
});
