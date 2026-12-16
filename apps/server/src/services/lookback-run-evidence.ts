import { CATALOG } from "@hindsightai/agent-mcp";
import { runEvents, runs, type Executor } from "@hindsightai/db";
import { and, desc, eq, gt, inArray, lt, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { AGENT_MCP_SERVER_NAME } from "../adapters/mcp-config";

const call = alias(runEvents, "lookback_tool_call");
const result = alias(runEvents, "lookback_tool_result");
const knownTools = CATALOG.filter((tool) => !tool.stub).map((tool) => tool.name);
const toolPrefix = `mcp__${AGENT_MCP_SERVER_NAME}__`;
const toolName = sql<string>`regexp_replace(${call.data}->>'tool', ${`^(${toolPrefix})?(flywheel_)?`}, '')`;
const fromAgentMcp = sql`(${call.data}->>'server' = ${AGENT_MCP_SERVER_NAME} or
  (${call.data}->>'server' is null and starts_with(${call.data}->>'tool', ${toolPrefix})))`;
const isFailure = sql<boolean>`(${result.data}->'isError' = 'true'::jsonb)`;
const followingLimit = 20;

// The two local adapters pair a call with its result by ID. Project only known names, owner kinds
// and event metadata. Free-form input and output may include private correspondence or credentials.
function outcomes(tx: Executor, companyId: string, scope: SQL) {
  return tx.select({
    id: result.id, runId: runs.id, taskId: runs.taskId, seq: result.seq, at: result.createdAt,
    tool: toolName, failed: isFailure,
    ownerKind: sql<string | null>`case when ${call.data}->'input'->>'ownerKind' in ('task','agent','company','pipeline')
      then ${call.data}->'input'->>'ownerKind' end`,
  }).from(runs)
    .innerJoin(call, and(eq(call.companyId, companyId), eq(call.runId, runs.id), eq(call.kind, "tool_use")))
    .innerJoin(result, and(eq(result.companyId, companyId), eq(result.runId, runs.id), eq(result.kind, "tool_result"),
      lt(call.seq, result.seq), sql`${result.data}->>'id' = ${call.data}->>'id'`))
    .where(and(eq(runs.companyId, companyId), fromAgentMcp, inArray(toolName, knownTools), scope));
}

export function lookbackToolFailures(tx: Executor, companyId: string, taskIds: string[]) {
  return outcomes(tx, companyId, and(inArray(runs.taskId, taskIds), isFailure)!)
    .orderBy(result.createdAt, result.seq);
}

export async function readFailureSequence(tx: Executor, companyId: string, id: string) {
  const [failure] = await outcomes(tx, companyId, and(eq(result.id, id), isFailure)!);
  if (!failure) return;
  const inRun = eq(runs.id, failure.runId);
  const [previous] = await outcomes(tx, companyId, and(inRun, lt(result.seq, failure.seq))!)
    .orderBy(desc(result.seq)).limit(1);
  const later = await outcomes(tx, companyId, and(inRun, gt(result.seq, failure.seq))!)
    .orderBy(result.seq).limit(followingLimit + 1);
  const truncated = later.length > followingLimit;
  const attempts = [...(previous ? [previous] : []), failure, ...later.slice(0, followingLimit)];
  // A successful retry after a long detour still identifies the eventual outcome of the failed operation.
  if (truncated && !later.slice(0, followingLimit).some((row) => row.tool === failure.tool && row.failed === false)) {
    const [retry] = await outcomes(tx, companyId, and(inRun, gt(result.seq, attempts.at(-1)!.seq),
      eq(toolName, failure.tool), eq(isFailure, false))!).orderBy(result.seq).limit(1);
    if (retry) attempts.push(retry);
  }
  return { failureId: id, attempts, truncated };
}
