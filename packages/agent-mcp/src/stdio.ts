import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readEnv } from "./env";
import { createAgentMcpServerAsync } from "./server";

const server = await createAgentMcpServerAsync(readEnv());
await server.connect(new StdioServerTransport());
