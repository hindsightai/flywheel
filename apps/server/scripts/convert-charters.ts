import { and, eq } from "drizzle-orm";
import { agents, businessFunctions, packageInstallations, packageInstallationRevisions, type Database } from "@hindsightai/db";
import { DEFAULT_LEAD_RESPONSIBILITY, initialRoleCharter, SYSTEM_ACTOR } from "@hindsightai/shared";
import { originalAssignmentLead } from "../src/repos/assignment-origin";
import { lockCompany } from "../src/repos/companies";
import { findDocumentByOwnerKey, listRevisions, lockDocument } from "../src/repos/documents";
import { reviseCharterWithin } from "../src/services/charter";
import { ASSIGNMENT_CHARTER, LEGACY_ASSIGNMENT_CHARTER } from "./legacy-charters";

const migration = "Separate standing responsibility from run instructions.";
const stock = new Set([ASSIGNMENT_CHARTER, LEGACY_ASSIGNMENT_CHARTER]);
type Mode = "preview" | "apply" | { restore: string };
type Entry = { agentId: string; action: string; oldRevisionId?: string; newRevisionId?: string };

/** One function per transaction. Rollback names the revision from an apply receipt. */
export async function convertCharters(db: Database, companyId: string, functionId: string, mode: Mode = "preview"): Promise<Entry[]> {
  return db.transaction(async tx => {
    if (!await lockCompany(tx, companyId)) throw new Error("Organization not found");
    const roster = await tx.select({ agentId: agents.id }).from(agents)
      .where(and(eq(agents.companyId, companyId), eq(agents.businessFunctionId, functionId)));
    const results: Entry[] = [];
    for (const { agentId } of roster) results.push(await inspect(agentId));
    return results;

    async function inspect(agentId: string): Promise<Entry> {
      const skip = (action: string) => ({ agentId, action });
      const found = await findDocumentByOwnerKey(tx, companyId, "agent", agentId, "charter");
      const doc = found && await lockDocument(tx, companyId, found.id);
      if (!doc?.currentRevisionId || doc.ownerId !== agentId || doc.ownerKind !== "agent" || doc.key !== "charter") return skip("missing-document");
      const [agent] = await tx.select().from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)));
      const [fn] = await tx.select().from(businessFunctions).where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)));
      if (!agent || agent.status === "retired" || agent.hiredByAgentId || agent.businessFunctionId !== functionId ||
          !fn?.optionalPlanning || fn.leadAgentId !== agentId || !agent.solutionRoleKey ||
          await originalAssignmentLead(tx, companyId, functionId) !== agentId) return skip("ownership");
      const [current, prior, older] = await listRevisions(tx, companyId, doc.id);
      if (!current || current.id !== doc.currentRevisionId || current.body !== agent.charter) return skip("mismatch");

      let body: string;
      if (typeof mode === "object") {
        if (mode.restore !== current.id || current.authorKind !== "system" || current.summary !== migration ||
            current.revisionNumber !== 2 || !prior || prior.revisionNumber !== 1 || !stock.has(prior.body) || older) return skip("not-current-migration");
        body = prior.body;
      } else {
        if (prior || current.revisionNumber !== 1) return skip("history");
        if (!stock.has(current.body)) return skip("custom");
        const [pin] = await tx.select({ definition: packageInstallationRevisions.definition, sources: packageInstallations.sources })
          .from(packageInstallations).leftJoin(packageInstallationRevisions, and(
            eq(packageInstallationRevisions.id, packageInstallations.activeRevisionId),
            eq(packageInstallationRevisions.installationId, packageInstallations.id)))
          .where(and(eq(packageInstallations.companyId, companyId), eq(packageInstallations.businessFunctionId, functionId)));
        const role = pin?.definition?.solution.roles.find(r => r.key === agent.solutionRoleKey && r.lead);
        if (!pin) body = DEFAULT_LEAD_RESPONSIBILITY;
        else {
          if (!role || !pin.sources) return skip("missing-role");
          body = initialRoleCharter(role, pin.sources.variables, "direct");
        }
        if (stock.has(body) || !body.trim()) return skip("invalid-responsibility");
        if (mode === "preview") return { agentId, action: "convert", oldRevisionId: current.id };
      }
      const restore = typeof mode === "object";
      await reviseCharterWithin(tx, companyId, agentId, body, SYSTEM_ACTOR, restore ? "Restore the previous assignment charter." : migration);
      const updated = await lockDocument(tx, companyId, doc.id);
      if (!updated?.currentRevisionId || updated.currentRevisionId === current.id) throw new Error("Missing charter revision");
      return { agentId, action: restore ? "restored" : "converted", oldRevisionId: current.id, newRevisionId: updated.currentRevisionId };
    }
  });
}
