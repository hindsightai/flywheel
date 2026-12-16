import { AgentTool, type AgentToolResult } from "@hindsightai/shared";
import { z } from "zod";
import { createApiClient } from "./client";
import type { AgentMcpEnv } from "./env";

export interface DynamicTool {
  /** The server-side name, `<applicationKey>__<toolName>`. */
  name: string;
  title: string;
  /**
   * What the upstream tool said, with the connection named at the end: `"Search the workspace (through Notion
   * (team))"`. Composed here and not in `server.ts`, so the string the model reads has exactly one author and the
   * test that asserts the connection appears can assert it on the descriptor.
   */
  description: string;
  /** Kept separately as well, because `registerTool`'s annotations and a future grouping both want it unjoined. */
  connectionName: string;
  /** The upstream tool's JSON Schema, passed through untouched: the harness validates against what the tool said. */
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
  call(args: Record<string, unknown>, fetchImpl: typeof fetch): Promise<unknown>;
}

export const toolNameOf = (tool: DynamicTool): string => `flywheel_${tool.name}`;

/** Only the envelope. Each item is validated on its own, so one malformed row does not cost the agent the rest. */
const ListEnvelope = z.object({ items: z.array(z.unknown()) });

/**
 * What a refusal reads like on this side of the wire. There is no operator here and no `en.json` within reach, so
 * the sentence the server wrote is passed through as-is and `rate_limited` gets the one thing the server's sentence
 * cannot carry: when to come back. UTC is named because the model has no timezone either.
 */
function refusal(result: AgentToolResult): string {
  const base = result.message.trim() || `The call answered ${result.status}.`;
  if (result.status === "rate_limited" && result.retryAt) return `${base} Try again after ${result.retryAt.slice(11, 16)} UTC.`;
  return base;
}

function toDynamicTool(env: AgentMcpEnv, item: AgentTool): DynamicTool {
  // `description` is what the upstream tool said and may be empty; the title is the fallback, and the connection
  // name is always on the end so the model can tell two Notions apart without a second field.
  const said = item.description.trim() || item.title;
  return {
    name: item.name,
    title: item.title,
    description: `${said} (through ${item.connectionName})`,
    connectionName: item.connectionName,
    inputSchema: item.riskLevel === "read" ? item.inputSchema : {
      ...item.inputSchema, properties: { ...item.inputSchema.properties as Record<string, unknown>,
        flywheelDeliveryWorkProductId: { type: "string", description: "The work product to deliver when calling from a conversation." } },
    },
    readOnly: item.riskLevel === "read",
    async call(args: Record<string, unknown>, fetchImpl: typeof fetch): Promise<unknown> {
      const api = createApiClient(env, fetchImpl);
      // `encodeURIComponent` leaves `..` alone on purpose: `createApiClient` refuses such a path outright.
      const { flywheelDeliveryWorkProductId, ...upstream } = args;
      const result = await api<AgentToolResult>("POST", `/api/v1/agents/me/tools/${encodeURIComponent(item.name)}/call`, { arguments: upstream, ...(flywheelDeliveryWorkProductId ? { deliveryWorkProductId: flywheelDeliveryWorkProductId } : {}) });
      if (result.status === "waiting") return result;
      if (result.status === "ok") return result.result;
      // Every other status is a sentence the model acts on. `server.ts` turns a thrown error into an `isError`
      // text result, which is the shape a model reads; a protocol fault is not.
      throw new Error(refusal(result));
    },
  };
}

/**
 * What this agent may call right now, asked at start-up. A server that cannot answer leaves the agent with its
 * built-in tools and nothing on fire: a run is never failed because a connector list was unavailable, and the
 * agent finds out a tool is missing the way it always has — by not having it.
 */
export async function dynamicTools(env: AgentMcpEnv, fetchImpl: typeof fetch = fetch): Promise<DynamicTool[]> {
  let body: unknown;
  try {
    body = await createApiClient(env, fetchImpl)("GET", "/api/v1/agents/me/tools");
  } catch {
    return [];
  }
  const envelope = ListEnvelope.safeParse(body);
  if (!envelope.success) return [];
  const tools: DynamicTool[] = [];
  for (const raw of envelope.data.items) {
    const item = AgentTool.safeParse(raw);
    if (item.success) tools.push(toDynamicTool(env, item.data));
  }
  return tools;
}

/**
 * One `z.unknown()` per declared property, optional unless the schema says required. This exists so the SDK can
 * advertise parameter *names*; it is deliberately not a JSON-Schema-to-Zod translation. The harness validates
 * against the upstream schema itself and the server re-validates on arrival, so a second, partial copy of the
 * upstream rules here would only be a third opinion to disagree with.
 */
export function jsonSchemaToShape(schema: Record<string, unknown>): z.ZodRawShape {
  const properties = schema["properties"];
  if (schema["type"] !== "object" || properties === null || typeof properties !== "object") return {};
  const declared = Array.isArray(schema["required"]) ? schema["required"] : [];
  const required = new Set(declared.filter((key): key is string => typeof key === "string"));
  // `z.ZodRawShape` is a `Readonly<…>` index signature, so the shape is built mutable and handed back as one.
  const shape: Record<string, z.ZodUnknown | z.ZodOptional<z.ZodUnknown>> = {};
  for (const key of Object.keys(properties as Record<string, unknown>)) shape[key] = required.has(key) ? z.unknown() : z.unknown().optional();
  return shape;
}

/**
 * The shape as a schema the SDK will accept, **with a catchall**. The catchall is not decoration: a `z.object` with
 * no catchall strips every key it does not declare, so a connector that advertises `{ type: "object" }` and nothing
 * else — which is what a loosely specified MCP server sends, and what our own fake sends — would have every
 * argument the model wrote silently deleted between the harness and the server. Verified against SDK 1.32.1:
 * `normalizeObjectSchema` accepts an object schema as-is, `toJSONSchema` advertises `additionalProperties`, and the
 * parsed value the handler receives keeps the undeclared keys.
 */
export const inputSchemaFor = (schema: Record<string, unknown>) => z.object({ ...jsonSchemaToShape(schema) }).catchall(z.unknown());
