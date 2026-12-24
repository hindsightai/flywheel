import { expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { SOLUTIONS } from "@hindsightai/shared";
import { businessFunctions, deliverableTypes, tasks, newId, pipelineStages, workProductLookbacks, workProducts } from "@hindsightai/db";
import { createDefaultInstallContext } from "../support/harness";
import { createCompany, boundAgent, startRun, finishRun } from "../support/fixtures";
import { deliveryAuthorization } from "../../src/services/rule-holds";
import { assignmentPhase } from "../../src/repos/runs";
import { readDashboardLifecycle } from "../../src/services/function-dashboard";

it("starts every catalog entry with one reviewed assignment and preserves original delivery requirements", async () => {
  const lab = await createDefaultInstallContext({}, { runtime: "manual", databaseSuffix: "catalog_delivery" });
  try {
    // Keep hidden compatibility entries covered alongside separately published pilot packages.
    const entries = new Set([...Object.keys(SOLUTIONS), ...lab.services.solutions.list().map(item => item.key)]);
    for (const entry of entries) {
      const solution = lab.services.solutions.get(entry);
      const { id } = await createCompany(lab, { name: entry, slug: entry });
      const want = solution.startingWork.asksWhatToDo ? "Prepare an equipment list." : "";
      const ask = solution.startingWork.asks.find((item) => !item.shownWhen);
      const option = ask?.field.kind === "choice" ? ask.field.options[0] : null;
      const answer = option?.key ?? "https://example.org";
      const result = await lab.request("POST", "/api/v1/companies/" + id + "/solutions/" + entry + "/instantiate", {
        name: "",
        variables: {},
        want,
        answers: ask ? { [ask.key]: answer } : {},
        additionalInstructions: "Internal use only.",
        team: { kind: "new", name: "Department" },
      });
      expect(result.status, entry + " " + (await result.clone().text())).toBe(201);
      const made = await result.json();
      expect(made.introductionTaskId, entry).toBeNull();
      expect(made.agentIds, entry).toHaveLength(1);
      const assigned = (await lab.db.select().from(tasks).where(eq(tasks.companyId, id))).filter((t) => t.assigneeKind === "agent");
      expect(assigned, entry).toHaveLength(1);
      const task = assigned[0]!;
      expect(task.identifier, entry).toBe(made.assignmentIdentifier);
      expect(task.description).toContain("Internal use only.");
      if (ask) expect(task.description).toContain(option?.label ?? answer);
      expect(task.description).toContain(want || solution.identity.oneLine);
      expect(await assignmentPhase(lab.db, id, task.id, false)).toEqual({ kind: "owner" });
      const [fn] = await lab.db.select().from(businessFunctions).where(eq(businessFunctions.id, made.businessFunctionId));
      expect(fn?.kickoffPath).toEqual([]);
      const types = await lab.db.select().from(deliverableTypes).where(eq(deliverableTypes.businessFunctionId, made.businessFunctionId));
      const internal = types.filter((t) => t.completedBy === "internal_assignment");
      expect(internal, entry).toHaveLength(1);
      const stages = await lab.db.select().from(pipelineStages).where(eq(pipelineStages.pipelineId, internal[0]!.pipelineId!));
      expect(stages).toHaveLength(2);
      for (const declared of solution.produces) expect(types.find((t) => t.key === declared.key)?.completedBy).toBe(declared.completedBy);
      expect((await readDashboardLifecycle(lab.db, id, made.businessFunctionId)).delivery?.identifier).toBe(task.identifier);
      const agentId = made.agentIds[0]!;
      const token = await lab.services.keys.issueForAgent(id, agentId, "test", "standing");
      const call = async (run: string, body: Record<string, unknown>) => {
        const r = await lab.request("POST", "/api/v1/agents/me/assignment-delivery", body, boundAgent(token.token, run));
        expect(r.status, entry + " " + (await r.clone().text())).toBe(200);
        return r.json();
      };
      const owner = await startRun(lab, id, agentId, task.id);
      const saved = await call(owner.id, {
        action: "save_work_product",
        operationId: newId(),
        baseRevisionId: null,
        key: "reference",
        title: "Reference",
        note: "First version",
        body: "An internal reference.",
        initialSpec: {
          version: 1,
          recipient: "Operator",
          intendedUse: "Decide",
          outcome: "Verify",
          outputs: [{ key: "reference", title: "Reference", purpose: "Decide", completionCriteria: ["Readable"] }],
        },
      });
      expect((await readDashboardLifecycle(lab.db, id, made.businessFunctionId)).delivery?.outputs).toMatchObject([
        { key: "reference", workProductId: saved.workProductId },
      ]);
      await call(owner.id, { action: "request_delivery_review" });
      await finishRun(lab, owner.id);
      const reviewer = await startRun(lab, id, agentId, task.id);
      await call(reviewer.id, { action: "read_delivery", key: "reference" });
      await call(reviewer.id, { action: "record_delivery_review", decision: "accept", assessment: "Checked internal reference." });
      await lab.db.transaction((tx) => lab.services.tasks.doneWithin(tx, id, task.id, "Ready", { kind: "agent", id: agentId }));
      const [product] = await lab.db.select().from(workProducts).where(eq(workProducts.id, saved.workProductId));
      expect(product?.typeId).toBe(internal[0]!.id);
      expect(product?.closedAt).toBeTruthy();
      expect(product?.sentOutAt).toBeNull();
      expect(product?.deliveryAuthorization).toBeNull();
      expect(product?.approvedRevisionId).toBe(saved.revisionId);
      const lookbacks = await lab.db.select().from(workProductLookbacks).where(eq(workProductLookbacks.workProductId, saved.workProductId));
      expect(lookbacks, entry).toHaveLength(1);
      // A default hold on sending work still applies after internal acceptance.
      if (solution.produces.length > 0 && !solution.rules.some((rule) => rule.act === "send_out_deliverable")) {
        await expect(
          lab.db.transaction((tx) => deliveryAuthorization(tx, product!)),
          entry,
        ).rejects.toThrow("Review the current deliverable");
      }
      expect((await lab.services.workProducts.list(id, { library: true, limit: 10 })).items.map((i) => i.id)).toEqual([
        saved.workProductId,
      ]);
      await finishRun(lab, reviewer.id);
    }
  } finally {
    await lab.close();
  }
}, 120000);
