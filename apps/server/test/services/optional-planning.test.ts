import { expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { businessFunctions, routines, routineTriggers } from "@hindsightai/db";
import { readDashboardLifecycle } from "../../src/services/function-dashboard";
import { createTestContext } from "../support/harness";
import { createCompany, startRun, boundAgent } from "../support/fixtures";

for (const entry of ["start-from-nothing", "write-and-send-the-newsletter"]) {
  it(entry + " can operate and revise strategy without commissioning a plan", async () => {
    const lab = await createTestContext({}, { databaseSuffix: "optionalplans" });
    try {
      const { id } = await createCompany(lab);
      const by = { kind: "user" as const, id: lab.operator.id };
      const made = await lab.services.solutions.instantiate(id, entry, {
        name: "Field reports", want: "Prepare a private field report.", variables: {},
      }, by);
      const businessFunctionId = made.businessFunctionId;
      const lead = made.agentIds[0]!;
      const key = await lab.services.keys.issueForAgent(id, lead, "test", "standing");
      const run = await startRun(lab, id, lead, made.taskIds[0]!);
      const post = (path: string, body: object) => lab.request("POST", "/api/v1/agents/me/" + path, body, boundAgent(key.token, run.id));
      const rows = await lab.db.select().from(routines).where(eq(routines.businessFunctionId, businessFunctionId));
      const routine = rows.find(r => r.keptKey)!;
      expect((await lab.services.routines.runNow(id, routine.id, by)).outcome).toBe("materialised");
      for (const r of rows.filter(r => !r.keptKey)) {
        const triggers = await lab.db.select().from(routineTriggers).where(eq(routineTriggers.routineId, r.id));
        expect(triggers.some(t => t.enabled)).toBe(false);
      }
      const scheduled = rows.find(r => !r.keptKey && r.enabled && r.agentId === lead);
      if (entry === "write-and-send-the-newsletter") expect(scheduled).toBeDefined();
      if (scheduled) {
        const [trigger] = await lab.db.select().from(routineTriggers).where(eq(routineTriggers.routineId, scheduled.id));
        // Replay the pre-upgrade state. No inherited schedule may wake the lead on upgrade.
        await lab.db.update(businessFunctions).set({ optionalPlanning: false }).where(eq(businessFunctions.id, businessFunctionId));
        await lab.db.update(routineTriggers).set({ enabled: true, nextDueAt: new Date(0) }).where(eq(routineTriggers.id, trigger!.id));
        const migration = await readFile(new URL("../../../../packages/db/migrations/0229_optional_planning.sql", import.meta.url), "utf8");
        for (const statement of migration.split("--> statement-breakpoint").slice(1)) await lab.db.execute(sql.raw(statement));
        await lab.services.routines.sweep();
        expect(await lab.services.routines.runs(id, { routineId: scheduled.id })).toHaveLength(0);
        const patch = async (changes: object) => {
          const res = await lab.request("PATCH", "/api/v1/companies/" + id + "/routines/" + scheduled.id,
            { ...changes, summary: "The boss requested weekly internal reports." }, boundAgent(key.token, run.id));
          expect(res.status, await res.clone().text()).toBe(200);
        };
        await patch({ schedule: { kind: "cron", expression: "0 9 * * 1", timeZone: "UTC" } });
        const [edited] = await lab.db.select().from(routineTriggers).where(eq(routineTriggers.id, trigger!.id));
        expect(edited!.enabled).toBe(false);
        await patch({ scheduleEnabled: true });
        const [enabled] = await lab.db.select().from(routineTriggers).where(eq(routineTriggers.id, trigger!.id));
        expect(enabled!.enabled).toBe(true);
        expect(enabled!.nextDueAt).toBeTruthy();
        await lab.services.routines.sweep(enabled!.nextDueAt!);
        expect(await lab.services.routines.runs(id, { routineId: scheduled.id })).toMatchObject([{ outcome: "materialised" }]);
      }
      let baseRevisionId: string | null = null;
      for (const [index, body] of ["Test two audiences.", "Focus on returning customers."].entries()) {
        const res = await post("plan", { businessFunctionId, baseRevisionId, body, reason: "Revisit the evidence." });
        expect(res.status, await res.clone().text()).toBe(200);
        const { currentRevision } = await res.json();
        expect(currentRevision.revisionNumber).toBe(index + 1);
        baseRevisionId = currentRevision.id;
      }
      const approval = await post("plan/approval", { businessFunctionId });
      expect(approval.status, await approval.clone().text()).toBe(409);
      const local = await post("documents", {
        baseRevisionId: null, ownerKind: "task", ownerId: made.taskIds[0], key: "plan", title: "Approach",
        body: "Interview two users.", summary: "Narrow the scope.",
      });
      expect(local.ok, await local.clone().text()).toBe(true);
      const plan = await lab.request("GET", "/api/v1/companies/" + id + "/business-functions/" + businessFunctionId + "/plan");
      const saved = await plan.json();
      expect(saved).toMatchObject({ optionalPlanning: true, request: null, document: { currentRevision: { body: "Focus on returning customers." } } });
      expect((await readDashboardLifecycle(lab.db, id, businessFunctionId)).plan).toMatchObject({
        status: "optional", documentId: saved.document.id,
      });
      const [fn] = await lab.db.select().from(businessFunctions).where(eq(businessFunctions.id, businessFunctionId));
      expect(fn?.optionalPlanning).toBe(true);
      expect(fn?.planAcceptedAt).toBeNull();
      expect(fn?.planAcceptedRevisionId).toBeNull();
      expect(fn?.planDeliveryScopes ?? []).toEqual([]);
    } finally { await lab.close(); }
  }, 60000);
}
