import { and, eq } from "drizzle-orm";
import { agents, businessFunctions, teams, type Executor } from "@hindsight-os/db";
import type { RequestActor } from "../auth/current-actor";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";

/** The refusal an agent reads when it is not the lead of the function's team. */
export const ONLY_THE_LEAD = "Only the team lead shapes the team's work.";

/**
 * Part 6, Task 6.2: the lead of a team declares a deliverable type, a routine or a measure for its function.
 *
 * A person passes. An agent passes only when it is `teams.leadAgentId` of the function's team, and it must give
 * a reason. The progress route lists the change with that reason.
 */
export async function requireLeadWhenAgent(db: Executor, companyId: string, businessFunctionId: string, actor: RequestActor | null, reason: string | undefined): Promise<void> {
  if (actor?.kind !== "agent") return;
  const [row] = await db
    .select({ leadAgentId: teams.leadAgentId })
    .from(businessFunctions)
    .leftJoin(teams, eq(teams.id, businessFunctions.teamId))
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, businessFunctionId)))
    .limit(1);
  if (!row) throw new NotFoundError("Business function not found", { companyId, businessFunctionId });
  if (row.leadAgentId !== actor.id) throw new ForbiddenError(ONLY_THE_LEAD, { businessFunctionId, agentId: actor.id });
  if (!reason?.trim()) throw new ValidationError("Give the reason for the change.", { field: "reason" });
}

/** The agent a lead gives a routine to works on the function's team. */
export async function requireOnTeam(db: Executor, companyId: string, businessFunctionId: string, agentId: string): Promise<void> {
  const [row] = await db
    .select({ id: agents.id })
    .from(agents)
    .innerJoin(businessFunctions, eq(businessFunctions.teamId, agents.teamId))
    .where(and(eq(agents.companyId, companyId), eq(agents.id, agentId), eq(businessFunctions.id, businessFunctionId)))
    .limit(1);
  if (!row) throw new ValidationError("Give the routine to an agent of your team.", { field: "agentId", agentId });
}
