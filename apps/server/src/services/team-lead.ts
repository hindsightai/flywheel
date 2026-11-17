import { and, eq } from "drizzle-orm";
import { agents, businessFunctions, type Executor } from "@hindsight-os/db";
import type { RequestActor } from "../auth/current-actor";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { leadOfFunction } from "../repos/function-of-task";

/** The refusal an agent reads when it is not the lead of the function. */
export const ONLY_THE_LEAD = "Only the team lead shapes the team's work.";

/**
 * Part 6, Task 6.2: the lead of a team declares a deliverable type, a routine or a measure for its function.
 *
 * A person passes. An agent passes only when it is the function's lead, and it must give a reason. The progress
 * route lists the change with that reason.
 *
 * Functional teams, Task 9: the function's lead is `business_functions.lead_agent_id`. In a team with two
 * functions, the lead of one function does not shape the work of the other.
 */
export async function requireLeadWhenAgent(db: Executor, companyId: string, businessFunctionId: string, actor: RequestActor | null, reason: string | undefined): Promise<void> {
  if (actor?.kind !== "agent") return;
  const [row] = await db
    .select({ id: businessFunctions.id })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, businessFunctionId)))
    .limit(1);
  if (!row) throw new NotFoundError("Business function not found", { companyId, businessFunctionId });
  if ((await leadOfFunction(db, companyId, businessFunctionId)) !== actor.id) throw new ForbiddenError(ONLY_THE_LEAD, { businessFunctionId, agentId: actor.id });
  if (!reason?.trim()) throw new ValidationError("Give the reason for the change.", { field: "reason" });
}

/** True when the agent works on the team of the function. */
export async function isOnTeam(db: Executor, companyId: string, businessFunctionId: string, agentId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: agents.id })
    .from(agents)
    .innerJoin(businessFunctions, eq(businessFunctions.teamId, agents.teamId))
    .where(and(eq(agents.companyId, companyId), eq(agents.id, agentId), eq(businessFunctions.id, businessFunctionId)))
    .limit(1);
  return row !== undefined;
}

/**
 * The agent works on the function's team. A lead gives a routine only to such an agent, and an agent acts on a function
 * only as such an agent. `refusal` is the error of an agent of another team. Left out, it is the routine's 400.
 */
export async function requireOnTeam(db: Executor, companyId: string, businessFunctionId: string, agentId: string, refusal?: () => Error): Promise<void> {
  if (!(await isOnTeam(db, companyId, businessFunctionId, agentId))) throw refusal ? refusal() : new ValidationError("Give the routine to an agent of your team.", { field: "agentId", agentId });
}
