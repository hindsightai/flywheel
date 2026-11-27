import { and, eq, isNull } from "drizzle-orm";
import { rules, type Database, type Executor } from "@hindsight-os/db";
import { ORGANIZATION_DEFAULT_RULES, ORGANIZATION_GUARDRAILS, STANDARD_GUARDRAILS, SYSTEM_ACTOR, type Actor } from "@hindsight-os/shared";
import type { Logger } from "../log";
import { listCompanyIds, lockCompany } from "../repos/companies";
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
  ids.push(...(await ensureOrganizationDefaultRulesWithin(writer, tx, companyId, actor)));
  return ids;
}

/**
 * The default rules with no act, once per organization, on the caller's transaction. The caller holds the
 * organization lock.
 *
 * A change of a rule writes a new row and keeps the old one. So the first row, with the source `guardrail` and no
 * act, stays for ever, also after the person changed or removed the rule. The rule then never comes back.
 */
export async function ensureOrganizationDefaultRulesWithin(writer: RuleWriter, tx: Executor, companyId: string, actor: Actor): Promise<string[]> {
  const ids: string[] = [];
  for (const rule of ORGANIZATION_DEFAULT_RULES) {
    const [had] = await tx
      .select({ id: rules.id })
      .from(rules)
      .where(and(eq(rules.companyId, companyId), isNull(rules.businessFunctionId), eq(rules.source, "guardrail"), isNull(rules.act)))
      .limit(1);
    if (had) continue;
    const written = await writer.createWithin(tx, companyId, { businessFunctionId: null, text: rule.text, reason: null, act: null, setting: null, effect: "hold", tool: null, source: "guardrail", status: "active" }, actor);
    ids.push(written.id);
  }
  return ids;
}

/** The start of the server: each organization that never had a default rule gets it, with the check of the function above. */
export async function ensureDefaultRulesOfEveryOrganization(db: Database, writer: RuleWriter, log: Pick<Logger, "error">): Promise<void> {
  for (const companyId of await listCompanyIds(db)) {
    try {
      await db.transaction(async (tx) => {
        // The lock comes first, as where a function is created. 2 servers that start at once then write 1 row.
        if (await lockCompany(tx, companyId)) await ensureOrganizationDefaultRulesWithin(writer, tx, companyId, SYSTEM_ACTOR);
      });
    } catch (err) {
      log.error("could not write the default rules of an organization", { companyId, error: err instanceof Error ? err.message : String(err) });
    }
  }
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
