import { z } from "zod";
import { Id } from "../domain/slug";
import { ConnectorKindKey } from "../connectors/kinds";
import { KindTools } from "./connectors";

/** One tool a connection holds, with the kinds that list it. */
export const ReachedTool = z.object({ identity: z.string(), name: z.string(), kinds: z.array(ConnectorKindKey) }).meta({ id: "ReachedTool" });
export type ReachedTool = z.infer<typeof ReachedTool>;

/** One connection the agent can reach, and how the organization connected it. */
export const ReachedConnection = z
  .object({ connectionId: Id, name: z.string(), through: z.enum(["composio", "arcade", "direct", "browser"]), tools: z.array(ReachedTool) })
  .meta({ id: "ReachedConnection" });
export type ReachedConnection = z.infer<typeof ReachedConnection>;

/** What `list_connections` answers. `kind` is null unless the agent named a kind. */
export const AgentConnections = z.object({ connections: z.array(ReachedConnection), kind: KindTools.nullable() }).meta({ id: "AgentConnections" });
export type AgentConnections = z.infer<typeof AgentConnections>;
