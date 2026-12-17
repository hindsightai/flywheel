import { screen, within } from "@testing-library/react";
import { api, company, ids, toolInvocation, toolPolicy, writer } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { AuditTable } from "../../../src/components/tools/audit-table";

const co = company();
const base = api(`/companies/${co.id}`);

const withCalls = (items: unknown[], policies: unknown[] = []): MockRoute[] => [
  { path: `${base}/tool-invocations?limit=50`, body: { items } },
  { path: `${base}/tool-policies`, body: { items: policies } },
  { path: `${base}/agents`, body: { items: [writer()] } },
];

describe("the audit table", () => {
  it("shows what was called, by whom, what was decided, and how long it took — and no arguments", async () => {
    mockFetch(withCalls([toolInvocation({ toolName: "notion__search_pages", status: "succeeded", decision: "allow", latencyMs: 142, argumentsSummary: { keys: ["q"], bytes: 18 } })]));
    renderWithProviders(<AuditTable />, { company: co });
    expect(await screen.findByText("Search pages")).toBeInTheDocument();
    expect(screen.queryByText("notion__search_pages")).toBeNull();
    expect(screen.getByText("Wren Ito")).toBeInTheDocument();
    expect(screen.getByText("Allowed")).toBeInTheDocument();
    expect(screen.getByText("142 ms")).toBeInTheDocument();
    // The keys, never the values: an audit trail that quoted arguments would be a second place a secret can land.
    expect(screen.getByText("q")).toBeInTheDocument();
    expect(screen.queryByText("18")).not.toBeInTheDocument();
  });

  it("a denied call says which rule said no, and a rate-limited one says nobody owes it an answer", async () => {
    mockFetch(
      withCalls(
        [
          toolInvocation({ id: ids.invocation, toolName: "notion__delete_page", status: "denied", decision: "deny", reason: "policy_block", policyIds: [ids.toolPolicy], latencyMs: null, argumentsSummary: null }),
          toolInvocation({ id: ids.invocation2, toolName: "notion__create_page", status: "rate_limited", decision: "rate_limited", reason: "rate_limited", policyIds: [ids.toolPolicy2], latencyMs: null, argumentsSummary: null }),
        ],
        [toolPolicy({ id: ids.toolPolicy, name: "No deletes" }), toolPolicy({ id: ids.toolPolicy2, name: "Minute", policyType: "rate_limit", config: { limit: 5, windowKind: "minute", scope: "agent" } })],
      ),
    );
    renderWithProviders(<AuditTable />, { company: co });
    const rows = await screen.findAllByRole("row");
    expect(within(rows[1]!).getByText("Blocked")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Blocked by No deletes.")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Too many calls")).toBeInTheDocument();
    expect(within(rows[2]!).getByText("Too many calls for now; the limit clears on its own.")).toBeInTheDocument();
  });
});
