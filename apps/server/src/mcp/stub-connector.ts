import type { McpConnector, McpSession, McpToolDescriptor } from "./client";

/**
 * The connector the e2e server runs with. It is not a mock framework: it serves one fixed catalog and canned
 * results, because the e2e's job is to prove the *operator's* path works end to end, and the call path's edge
 * cases are the server tests in Task 9. Never reachable in production: `config.stubMcp` is
 * `HOS_STUB_MCP === "1"`, which only scripts/e2e.mjs and the Playwright web-server block set.
 *
 * Two tools on purpose: one the risk classifier reads as `read` and one it reads as `write`, so a single refresh
 * produces both badges and the approval rule in the flow has something to stop.
 */
const TOOLS: McpToolDescriptor[] = [
  {
    name: "search_pages",
    description: "Search the workspace",
    inputSchema: { type: "object", properties: { q: { type: "string" } }, required: ["q"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "create_page",
    description: "Create a page",
    inputSchema: { type: "object", properties: { title: { type: "string" } }, required: ["title"] },
  },
];

export const stubConnector: McpConnector = async () => {
  const session: McpSession = {
    listTools: async () => TOOLS.map((tool) => ({ ...tool })),
    callTool: async (name, args) => ({
      content: [{ type: "text", text: name === "search_pages" ? "two pages" : `created ${String(args.title ?? "")}` }],
    }),
    close: async () => {},
  };
  return session;
};
