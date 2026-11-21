import type { Executor } from "@hindsight-os/db";
import { findAgent } from "../repos/agents";
import { findUserById } from "../repos/users";

/**
 * Plan Part A, Task A4: who said the words of a retained event. Hindsight uses the authority to decide which
 * fact wins a conflict. A person comes first, then an agent, then the system.
 */
export interface Speaker {
  kind: "person" | "agent" | "system";
  name: string;
}

/** A server sweep or a job speaks as the system. */
export const SYSTEM_SPEAKER: Speaker = { kind: "system", name: "Hindsight OS" };

/** The first line of the content. Fact extraction then credits the words to the right speaker. */
export function speakerLine(speaker: Speaker): string {
  const role = speaker.kind === "person" ? "the person" : speaker.kind;
  return `${speaker.name} (${role}) wrote:`;
}

/** The speaker for a person, an agent or the system. A person or an agent the server cannot find keeps its kind. */
export async function speakerOf(db: Executor, companyId: string, actor: { kind: "user" | "agent" | "system"; id: string | null } | null): Promise<Speaker> {
  if (!actor?.id || actor.kind === "system") return SYSTEM_SPEAKER;
  if (actor.kind === "user") return { kind: "person", name: (await findUserById(db, actor.id))?.displayName ?? "The person" };
  return { kind: "agent", name: (await findAgent(db, companyId, actor.id))?.name ?? "An agent" };
}
