import type { Executor } from "@hindsight-os/db";
import { findAgent } from "../repos/agents";
import { findUserById } from "../repos/users";

/** Who said the words of a note. The query that sorts a note gives the name. */
export interface Speaker {
  kind: "person" | "agent" | "system";
  name: string;
}

/** A server sweep or a job speaks as the system. */
export const SYSTEM_SPEAKER: Speaker = { kind: "system", name: "Hindsight OS" };

/** The speaker for a person, an agent or the system. A person or an agent the server cannot find keeps its kind. */
export async function speakerOf(db: Executor, companyId: string, actor: { kind: "user" | "agent" | "system"; id: string | null } | null): Promise<Speaker> {
  if (!actor?.id || actor.kind === "system") return SYSTEM_SPEAKER;
  if (actor.kind === "user") return { kind: "person", name: (await findUserById(db, actor.id))?.displayName ?? "The person" };
  return { kind: "agent", name: (await findAgent(db, companyId, actor.id))?.name ?? "An agent" };
}
