import { and, eq } from "drizzle-orm";
import { agents, companies, type Executor } from "@hindsight-os/db";
import type { Actor, TenancySlot } from "@hindsight-os/shared";
import { NotFoundError } from "../errors";
import { findUserById } from "../repos/users";

/**
 * Spec §5: actor columns have no foreign key, so the service checks that the actor exists on every write.
 * An agent must belong to the organization. A person must exist, and the TENANCY slot must give the person a role
 * in the organization. A failed check is a 404 that names the field.
 */
export async function validateActor(db: Executor, tenancy: TenancySlot, companyId: string, actor: Actor | null, field: string): Promise<void> {
  if (!actor) return;
  if (actor.kind === "agent") {
    const [row] = await db
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.companyId, companyId), eq(agents.id, actor.id)))
      .limit(1);
    if (!row) throw new NotFoundError("Agent not found in this organization", { field, actor });
    return;
  }
  const person = await findUserById(db, actor.id);
  const [company] = await db.select({ id: companies.id, slug: companies.slug, hindsightBankId: companies.hindsightBankId }).from(companies).where(eq(companies.id, companyId)).limit(1);
  const role = person && company ? await tenancy.role(person, company) : null;
  if (!role) throw new NotFoundError("User is not a member of this organization", { field, actor });
}
