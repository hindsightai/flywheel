import { z } from "zod";
import type { McpToolDescriptor } from "./client";

export const BankConnection = z.object({ id: z.string().min(1), protocol: z.enum(["mcp", "rest"]) });
export const bankRecallTool: McpToolDescriptor = {
  name: "recall", description: "Search this connection's Hindsight bank for facts relevant to a question.",
  inputSchema: { type: "object", properties: { query: { type: "string", minLength: 1 } }, required: ["query"], additionalProperties: false },
  annotations: { readOnlyHint: true },
};

export function bankQuestion(name: string, args: Record<string, unknown>) {
  if (name !== bankRecallTool.name || Object.keys(args).length !== 1 || typeof args.query !== "string" || !args.query.trim())
    throw new Error("Supply one recall query for the configured bank");
  return args.query;
}

export function bankResult(bankId: string, result: unknown) {
  const data = z.object({ results: z.array(z.unknown()), error: z.never().optional(), isError: z.literal(false).optional() }).passthrough();
  const envelope = z.object({ isError: z.literal(false).optional(), content: z.array(z.object({ type: z.literal("text"), text: z.string() })), structuredContent: z.unknown().optional() }).safeParse(result);
  let parsed = data.safeParse(envelope.success ? envelope.data.structuredContent : result);
  if (!parsed.success && envelope.success && envelope.data.content.length === 1) {
    try { parsed = data.safeParse(JSON.parse(envelope.data.content[0]!.text)); } catch { /* Unrecognized read response. */ }
  }
  if (!parsed.success) throw new Error("The bank did not return a successful recall response");
  return { content: [{ type: "text", text: JSON.stringify(parsed.data) }], _meta: { "hindsight-os/access-observation":
    { service: "hindsight", scope: "resource", resourceId: bankId, kind: "read", operation: "read" } } };
}
