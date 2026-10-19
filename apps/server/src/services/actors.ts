import { and, eq } from "drizzle-orm";
import { agents, companyMembers, type Executor } from "@hindsight-os/db";
import type { Actor, User } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";

/**
 * Spec §5: actor columns have no foreign key, so existence is checked here on every write.
 * An agent must belong to the company; a user must be a member of it. A failed check is a 404
 * naming the field, the rule the agent service set for an unknown manager.
 */
export async function validateActor(db: Executor, companyId: string, actor: Actor | null, field: string): Promise<void> {
  if (!actor) return;
  if (actor.kind === "agent") {
    const [row] = await db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.companyId, companyId), eq(agents.id, actor.id)))
      .limit(1);
    if (!row) throw new NotFoundError("Agent not found in this company", { field, actor });
    return;
  }
  const [member] = await db
    .select({ userId: companyMembers.userId })
    .from(companyMembers)
    .where(and(eq(companyMembers.companyId, companyId), eq(companyMembers.userId, actor.id)))
    .limit(1);
  if (!member) throw new NotFoundError("User is not a member of this company", { field, actor });
}

/** The acting user as an actor; every write in the foundation is attributed this way. */
export const userActor = (user: User): Actor => ({ kind: "user", id: user.id });
