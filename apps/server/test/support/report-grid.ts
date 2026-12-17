import type { AxNode } from "../../src/services/browser-local";

export function reportGrid(headers: string[], rows: string[][], name = "Report data."): AxNode[] {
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
