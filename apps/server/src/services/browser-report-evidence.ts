import type { AxNode } from "./browser-local";

/** The service owns these controls. Search boxes, caller arguments and free-form page text never identify a report result. */
export interface ReportGridDeclaration {
  origin: string;
  path: string;
  route: RegExp;
  grid: string;
  resourceColumn: string;
  resultColumn: string;
  resource: RegExp;
}

export const googleAnalyticsReport: ReportGridDeclaration = {
  origin: "https://analytics.google.com",
  path: "/analytics/web/",
  route: /^#\/(?:a\d+)?p\d+\/reports\/explorer(?:\?|$)/,
  grid: "Report data.",
  resourceColumn: "Hostname",
  resultColumn: "Views",
  resource: /^(?=.{1,240}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i,
};

function matches(url: URL, report: ReportGridDeclaration) {
  return url.origin === report.origin && !url.username && !url.password && url.pathname === report.path && report.route.test(url.hash);
}

export function reportAt(href: string): ReportGridDeclaration | undefined {
  const url = URL.parse(href);
  return url ? [googleAnalyticsReport].find(report => matches(url, report)) : undefined;
}

export function findReportResources(href: string, nodes: AxNode[], report: ReportGridDeclaration): string[] {
  const url = URL.parse(href);
  if (!url || !matches(url, report)) return [];
  const byId = new Map(nodes.map(node => [node.nodeId, node]));
  const children = (node: AxNode) => (node.childIds ?? []).map(id => byId.get(id)).filter((child): child is AxNode => !!child);
  const role = (node: AxNode) => node.role?.value;
  const label = (node: AxNode) => String(node.name?.value ?? "").trim();
  const root = nodes.find(node => role(node) === "RootWebArea");
  if (!root) return [];
  const pending = [...children(root)];
  const found = new Set<string>();
  while (pending.length) {
    const node = pending.pop()!;
    if (role(node) === "RootWebArea" || role(node) === "Iframe") continue;
    if (node.ignored || role(node) !== "grid" || label(node) !== report.grid) {
      pending.push(...children(node));
      continue;
    }
    const rows = children(node).flatMap(child => role(child) === "rowgroup" ? children(child) : [child])
      .filter(child => !child.ignored && role(child) === "row");
    const columns = rows.map(children).find(cells => cells.some(cell => role(cell) === "columnheader" && label(cell) === report.resourceColumn));
    if (!columns) continue;
    const resource = columns.findIndex(cell => role(cell) === "columnheader" && label(cell) === report.resourceColumn);
    const metric = columns.findIndex(cell => role(cell) === "columnheader" && label(cell) === report.resultColumn);
    if (metric < 0) continue;
    for (const row of rows) {
      const cells = children(row);
      const id = cells[resource], value = cells[metric];
      if (cells.length !== columns.length || !id || !value || id.ignored || value.ignored ||
        role(id) !== "gridcell" || role(value) !== "gridcell") continue;
      if (report.resource.test(label(id)) && /^\d[\d,]*(?:\.\d+)?(?:\s*\([\d.,]+%\))?$/.test(label(value))) found.add(label(id));
    }
  }
  return [...found];
}
