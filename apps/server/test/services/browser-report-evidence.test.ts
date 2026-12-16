import { findReportResources, googleAnalyticsReport, type ReportGridDeclaration } from "../../src/services/browser-report-evidence";
import type { AxNode } from "../../src/services/browser-local";

const url = "https://analytics.google.com/analytics/web/#/a123p456/reports/explorer?params=_u.date00%3D20261209&r=all-pages-and-screens";
function table(headers: string[], rows: string[][], name = "Report data."): AxNode[] {
  const nodes: AxNode[] = [];
  function item(role: string, value: string, children: AxNode[] = []) {
    const node = { nodeId: String(nodes.length), role: { value: role }, name: { value }, childIds: children.map(n => n.nodeId) };
    nodes.push(node);
    return node;
  }
  const header = item("row", "", headers.map(cell => item("columnheader", cell)));
  const body = rows.map(row => item("row", "", row.map(cell => item("gridcell", cell))));
  item("RootWebArea", "", [item("grid", name, [item("rowgroup", "", [item("generic", "", [header]), ...body])])]);
  return nodes;
}
const headers = ["Index", "Page path and screen class", "Hostname", "Views", "Active users"];
const data = table(headers, [["1", "/p/first", "articles.example", "11 (55%)", "6 (75%)"], ["2", "/p/next", "other.example", "2 (10%)", "1 (12.5%)"]]);

it("reads the hostname dimension and measured views from the actual GA report grid", () => {
  expect(findReportResources(url, data, googleAnalyticsReport)).toEqual(["articles.example", "other.example"]);
});
it("ignores a hostname in the wrong column, report, frame or origin and non-result text", () => {
  expect(findReportResources(url, table(headers, [["1", "articles.example", "(not set)", "11", "6"]]), googleAnalyticsReport)).toEqual([]);
  expect(findReportResources(url, table(headers, [["1", "/", "articles.example", "Loading", "6"]]), googleAnalyticsReport)).toEqual([]);
  expect(findReportResources(url, table(headers, [["1", "/", "articles.example", "11", "6"]], "Search results"), googleAnalyticsReport)).toEqual([]);
  expect(findReportResources(url.replace("analytics.google.com", "example.test"), data, googleAnalyticsReport)).toEqual([]);
  expect(findReportResources(url.replace("/reports/explorer", "/admin"), data, googleAnalyticsReport)).toEqual([]);
  expect(findReportResources(url, [{ nodeId: "top", role: { value: "RootWebArea" }, childIds: [data.at(-1)!.nodeId] }, ...data], googleAnalyticsReport)).toEqual([]);
});
it("supports another service's declared grid and columns", () => {
  const ledger: ReportGridDeclaration = {
    origin: "https://ledger.example", path: "/accounts", route: /^#\/balances$/, grid: "Balances", resourceColumn: "Ledger", resultColumn: "Entries",
    resource: /^book-\d+$/,
  };
  expect(findReportResources("https://ledger.example/accounts#/balances", table(["Ledger", "Entries"], [["book-7", "0"]], "Balances"), ledger)).toEqual(["book-7"]);
});

it("only issues a receipt for a measured hostname on an active saved identity", async () => {
  const { browserReadObservation } = await import("../../src/services/access-observations");
  const page = { url, canonical: "", status: 200, reportResources: findReportResources(url, data, googleAnalyticsReport) };
  const login = { id: "33171227-9d61-41c8-92df-61c923fdc9ed", origins: ["https://analytics.google.com"], status: "unknown", hasState: true };
  expect(browserReadObservation(login, page, "articles.example")).toEqual({
    kind: "read", service: "https://analytics.google.com", resourceId: "articles.example", operation: "read", identityId: login.id,
  });
  expect(browserReadObservation(login, page, "unmeasured.example")).toBeNull();
  expect(browserReadObservation(login, page)).toBeNull();
  expect(browserReadObservation(login, { ...page, reportResources: ["articles.example"] })).toMatchObject({ resourceId: "articles.example" });
  for (const change of [{ status: "needs_sign_in" }, { hasState: false }, { origins: ["https://wrong.example"] }]) {
    expect(browserReadObservation({ ...login, ...change }, page, "articles.example")).toBeNull();
  }
  expect(browserReadObservation(login, { ...page, status: 403 }, "articles.example")).toBeNull();
});
