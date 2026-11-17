import { and, eq, isNull } from "drizzle-orm";
import { rules, type Executor } from "@hindsight-os/db";
import { ORGANIZATION_GUARDRAILS, STANDARD_GUARDRAILS, type Actor } from "@hindsight-os/shared";
import type { RuleService } from "./rules";

type RuleWriter = Pick<RuleService, "createWithin">;

/** The standard guardrails of one new function, on the caller's transaction. Returns the ids in guardrail order. */
async function writeStandardGuardrailsWithin(writer: RuleWriter, tx: Executor, companyId: string, businessFunctionId: string, actor: Actor): Promise<string[]> {
  const ids: string[] = [];
  for (const guardrail of STANDARD_GUARDRAILS) {
    const rule = await writer.createWithin(tx, companyId, { businessFunctionId, text: guardrail.text, reason: null, act: guardrail.act, setting: guardrail.setting ?? null, effect: "hold", tool: null, source: "guardrail", status: "active" }, actor);
    ids.push(rule.id);
  }
  return ids;
}

/**
 * Part C5b: the organization guardrails, once per organization, on the caller's transaction. Each one is a rule with
 * no business function.
 *
 * A guardrail is written only when the organization never had a rule row of its act for every team. A row the person
 * wrote, changed, removed or declined counts too, so a removed guardrail never comes back. The caller holds the organization lock,
 * so two installs at once write one row. Returns the ids it wrote.
 */
export async function ensureOrganizationGuardrailsWithin(writer: RuleWriter, tx: Executor, companyId: string, actor: Actor): Promise<string[]> {
  const ids: string[] = [];
  for (const guardrail of ORGANIZATION_GUARDRAILS) {
    const [had] = await tx
      .select({ id: rules.id })
      .from(rules)
      .where(and(eq(rules.companyId, companyId), isNull(rules.businessFunctionId), eq(rules.act, guardrail.act)))
      .limit(1);
    if (had) continue;
    const rule = await writer.createWithin(tx, companyId, { businessFunctionId: null, text: guardrail.text, reason: null, act: guardrail.act, setting: guardrail.setting ?? null, effect: "hold", tool: null, source: "guardrail", status: "active" }, actor);
    ids.push(rule.id);
  }
  return ids;
}

/**
 * The guardrails of one new function, on the caller's transaction: the standard guardrails, and the organization
 * guardrails when the organization never had them. Every path that makes a function calls this, so each new function
 * starts with the same set. The caller holds the organization lock. Returns the ids of the standard guardrails, in
 * guardrail order.
 */
export async function writeGuardrailsOfNewFunctionWithin(writer: RuleWriter, tx: Executor, companyId: string, businessFunctionId: string, actor: Actor): Promise<string[]> {
  const ids = await writeStandardGuardrailsWithin(writer, tx, companyId, businessFunctionId, actor);
  await ensureOrganizationGuardrailsWithin(writer, tx, companyId, actor);
  return ids;
}
