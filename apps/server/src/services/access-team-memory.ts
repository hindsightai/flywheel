import { and, eq } from "drizzle-orm";
import { agents, newId, teams, type Executor } from "@hindsight-os/db";
import { canonicalArgumentsHash } from "../crypto/tool-hashes";
import { ConflictError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { insertCallEvent } from "../repos/tool-call-events";
import { insertInvocation } from "../repos/tool-invocations";
import type { createTeamBanks } from "./team-banks";
import type { TrustService } from "./trust";

export type TeamMemoryAccess = {
  teamBanks: Pick<ReturnType<typeof createTeamBanks>, "existing">;
  trust: Pick<TrustService, "sourceTrustFor">;
};

/** Recall against the installed team memory slot. The caller cannot choose an endpoint, a key or another team's bank. */
export async function readAssignedTeamBank(tx: Executor, deps: TeamMemoryAccess, input: {
  companyId: string; agentId: string; runId: string | null | undefined; taskId: string | null;
  teamId: string | null; resourceId: string; serviceOrigin?: string | undefined;
}) {
  const { companyId, agentId, runId, resourceId } = input;
  if (!runId || await deps.trust.sourceTrustFor(tx, companyId, agentId, runId))
    throw new ConflictError("This run cannot verify team memory");
  const [team] = await tx.select({ id: teams.id }).from(agents)
    .innerJoin(teams, and(eq(teams.id, agents.teamId), eq(teams.companyId, companyId)))
    .where(and(eq(agents.id, agentId), eq(agents.companyId, companyId), eq(teams.hindsightBankId, resourceId),
      input.teamId ? eq(teams.id, input.teamId) : undefined)).for("share");
  const company = team && await findCompanyById(tx, companyId);
  const target = company && await deps.teamBanks.existing(company, team.id);
  if (!target || target.bankId !== resourceId) throw new ConflictError("The requested bank is outside this team's current memory binding");
  if (input.serviceOrigin && target.serviceOrigin !== input.serviceOrigin) throw new ConflictError("Read the requested bank on the server supplied by its owner");
  const startedAt = new Date();
  await target.hindsight.recallDocuments({ bankId: resourceId, query: "access verification", tags: [`team:${team.id}`], maxTokens: 1 },
    AbortSignal.timeout(5000));
  const current = await deps.teamBanks.existing(company, team.id);
  if (current?.bankId !== resourceId || current.providerFingerprint !== target.providerFingerprint)
    throw new ConflictError("The team's memory binding changed during the check");
  const checkedAt = new Date();
  const invocation = await insertInvocation(tx, { id: newId(), companyId, agentId, runId, taskId: input.taskId,
    toolName: "team_memory.recall", argumentsHash: canonicalArgumentsHash({ bankId: resourceId }), status: "succeeded",
    decision: "allow", reason: "team_memory", startedAt, completedAt: checkedAt });
  const proof = { kind: "read" as const, service: "hindsight", resourceId, operation: "read", identityId: undefined, accountId: undefined };
  await insertCallEvent(tx, { companyId, invocationId: invocation.id, kind: "upstream_finished", seq: 1,
    data: { accessObservation: proof, teamId: team.id, providerFingerprint: target.providerFingerprint } });
  return { serviceOrigin: target.serviceOrigin, proof, invocation, checkedAt, connectionId: null };
}
