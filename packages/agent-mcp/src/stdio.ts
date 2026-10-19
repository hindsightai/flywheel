import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readEnv } from "./env";
import { createAgentMcpServer } from "./server";

const server = createAgentMcpServer(readEnv());
await server.connect(new StdioServerTransport());
