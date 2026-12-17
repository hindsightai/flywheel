import { recoverWorkMemoryConnection, workMemoryConnection } from "./work-memory-connection";
import { functionDefinition } from "../repos/function-definition";
import { workMemoryInventory } from "./work-memory-inventory";
import { and, eq } from "drizzle-orm";
import { businessFunctions, type Database, type Executor } from "@hindsightai/db";
import { type WorkMemoryPolicy, type WorkMemorySettings } from "@hindsightai/shared";
import { findCompanyById } from "../repos/companies";
import type { TeamBanks } from "./team-banks";
import { ConflictError, NotFoundError } from "../errors";
import { findDeliverableType } from "../repos/business-functions";
import { graphOfPipeline, isTerminal } from "../repos/work-products";
import { getWorkMemoryPolicy, setWorkMemoryPolicyWithin } from "./work-product-memory";
import type { createWorkProductMemorySearch } from "./work-product-memory-search";

export function createWorkMemorySettings(
  db: Database,
  search: Pick<ReturnType<typeof createWorkProductMemorySearch>, "coverage">,
  banks: Pick<TeamBanks, "ofTeamId" | "existing" | "provisionReplacement">,
) {
  async function scope(tx: Executor, companyId: string, functionId: string, typeId: string) {
    const type = await findDeliverableType(tx, companyId, typeId);
    if (!type || type.businessFunctionId !== functionId) throw new NotFoundError("Work type unavailable.");
    const [fn] = await tx
      .select()
      .from(businessFunctions)
      .where(and(eq(businessFunctions.companyId, companyId), eq(businessFunctions.id, functionId)));
    if (!fn) throw new NotFoundError("Business function unavailable.");
    return { fn, type };
  }

  async function read(companyId: string, functionId: string, typeId: string): Promise<WorkMemorySettings> {
    const { fn, type } = await scope(db, companyId, functionId, typeId);
    const pipelineId = type.pipelineId;
    const graph = pipelineId ? await graphOfPipeline(db, pipelineId) : null;
    const terminalStages = graph?.stages.filter((stage) => isTerminal(graph, stage)).map(({ id, key, name }) => ({ id, key, name })) ?? [];
    const template = (await functionDefinition(db, functionId, fn.solutionKey))?.similarWork;
    let suggested: WorkMemoryPolicy | null = null;
    if (template && template.typeKey === type.key) {
      const terminals = template.terminals.flatMap(({ stageKey, ...mapping }) => {
        const stage = terminalStages.find((s) => s.key === stageKey);
        return stage ? [{ ...mapping, stageId: stage.id }] : [];
      });
      if (terminals.length === template.terminals.length) {
        suggested = {
          mode: template.mode,
          terminals,
          commitmentDecisionKey: template.commitmentDecisionKey,
          captureStopped: template.captureStopped,
        };
      }
    }
    return {
      ...(await getWorkMemoryPolicy(db, companyId, typeId)),
      ...(await workMemoryConnection(db, banks, companyId, fn.teamId)),
      recentAccounts: await workMemoryInventory(db, { companyId, functionId, typeId, latest: true, limit: 25 }),
      terminalStages,
      suggested,
      coverage: await search.coverage(companyId, functionId, typeId),
    };
  }

  async function write(companyId: string, functionId: string, typeId: string, policy: WorkMemoryPolicy) {
    const { fn } = await scope(db, companyId, functionId, typeId);
    if (policy.mode !== "disabled") {
      const company = await findCompanyById(db, companyId);
      if (!company || !(await banks.ofTeamId(company, fn.teamId))) throw new NotFoundError("Team bank unavailable.");
    }
    await db.transaction(async (tx) => {
      const current = await scope(tx, companyId, functionId, typeId);
      if (current.fn.teamId !== fn.teamId) throw new ConflictError("The team changed. Reload its capture settings.");
      await setWorkMemoryPolicyWithin(tx, companyId, typeId, policy);
    });
    return read(companyId, functionId, typeId);
  }
  async function reconnect(companyId: string, functionId: string, typeId: string, input: Parameters<typeof recoverWorkMemoryConnection>[4]) {
    const { fn } = await scope(db, companyId, functionId, typeId);
    await recoverWorkMemoryConnection(db, banks, companyId, fn.teamId, input);
    return read(companyId, functionId, typeId);
  }
  return { read, write, reconnect };
}
