import { readFile } from "node:fs/promises";
import { improvesWhenHigher } from "../../src/services/measure-value";
import { changeWorkDefinition } from "../../src/services/work-definitions";
import { and, eq, sql } from "drizzle-orm";
import { deliverableTypes, routines, businessFunctions, measures } from "@hindsightai/db";
import { KpiDefine, MeasureDefine, RoutineCreate } from "@hindsightai/shared";
import { beforeAll, afterAll, expect, it } from "vitest";
import { anAgentInEnvironment, createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";
import { choiceFieldsOf } from "../../src/services/deliverable-fields";

let lab: TestContext;
const teams: { companyId: string; functionId: string }[] = [];
beforeAll(async () => {
  lab = await createTestContext();
  for (const entry of ["automate-seo-strategy", "start-from-nothing"]) {
    const { id } = await createCompany(lab, { name: entry, slug: entry });
    const result = await lab.request("POST", "/api/v1/companies/" + id + "/solutions/" + entry + "/instantiate", {
      name: "",
      variables: {},
      want: "Reduce processing time",
      team: { kind: "new", name: "Operations" },
      answers: entry === "start-from-nothing" ? {} : { "your-site": "https://example.org" },
    });
    expect(result.status, await result.clone().text()).toBe(201);
    teams.push({ companyId: id, functionId: (await result.json()).businessFunctionId });
  }
}, 30000);
afterAll(async () => lab.close());

it("keeps a measure's direction local to each function, including the installed reports", async () => {
  for (const [index, { companyId, functionId }] of teams.entries()) {
    const better = index ? "lower" : "higher";
    const measure = await lab.services.facts.define(
      companyId,
      functionId,
      MeasureDefine.parse({
        key: "processing-time",
        name: "Processing time",
        source: "count",
        from: "Records",
        better,
      }),
    );
    expect(measure).toMatchObject({ better });
    expect(await improvesWhenHigher(lab.db, companyId, functionId, measure.key)).toBe(better === "higher");
    const progress = await lab.services.progress.read(companyId, functionId, {});
    expect(progress.measures.find((m) => m.key === measure.key)).toMatchObject({ better });
    if (!index) expect(progress.measures.find((m) => m.key === "average-position-in-search")).toMatchObject({ better: "lower" });
  }
});

it("runs unowned routines with no required role regardless of function origin", async () => {
  for (const { companyId, functionId } of teams) {
    const actor = { kind: "user" as const, id: lab.operator.id };
    const { routine } = await lab.services.routines.create(
      companyId,
      RoutineCreate.parse({
        name: "Observe demand",
        onOverlap: "queue_all",
        trigger: { kind: "schedule", enabled: true, schedule: { kind: "interval", everyMinutes: 60 } },
        taskTitle: "Count requests",
        businessFunctionId: functionId,
      }),
      actor,
    );
    const run = await lab.services.routines.runNow(companyId, routine.id, actor);
    expect(run.taskId, JSON.stringify(run)).toBeTruthy();
    const [trigger] = (await lab.services.routines.get(companyId, routine.id)).triggers;
    await lab.services.routines.sweep(new Date(Date.parse(trigger!.nextDueAt!) + 1000));
    const runs = await lab.services.routines.runs(companyId, { routineId: routine.id });
    expect(runs.filter((r) => r.taskId)).toHaveLength(2);
  }
});

it("backfills a legacy installation and respects subsequent removal of the last choice", async () => {
  const { companyId, functionId } = teams[0]!;
  const article = async () =>
    (
      await lab.db
        .select()
        .from(deliverableTypes)
        .where(and(eq(deliverableTypes.businessFunctionId, functionId), eq(deliverableTypes.key, "article")))
    )[0]!;
  const type = await article();
  const expected = choiceFieldsOf(type);
  expect(expected.length).toBeGreaterThan(0);
  await lab.services.facts.define(
    companyId,
    functionId,
    MeasureDefine.parse({
      key: "processing-time-pinned",
      name: "Processing time pinned",
      source: "count",
      from: "Records",
    }),
  );
  const [owned] = await lab.db
    .select()
    .from(routines)
    .where(and(eq(routines.businessFunctionId, functionId), eq(routines.ownerRole, "editor")));
  expect(owned).toBeDefined();
  const migration = await readFile(
    new URL("../../../../packages/db/migrations/0237_team_definition_parity.sql", import.meta.url),
    "utf8",
  );
  await lab.db.transaction(async (tx) => {
    // Simulate a pinned report with a derived key absent from the current catalog.
    await tx.execute(sql`UPDATE flywheel.package_installation_revisions v
      SET definition=jsonb_set(v.definition,'{solution,reports}',(v.definition #> '{solution,reports}') ||
        '[{"name":"Processing time pinned","better":"lower"}]'::jsonb)
      FROM flywheel.package_installations i WHERE v.id=i.active_revision_id AND i.business_function_id=${functionId}`);
    await tx
      .update(deliverableTypes)
      .set({ fields: sql`(select jsonb_agg(f-'choice') from jsonb_array_elements(fields) f)` })
      .where(eq(deliverableTypes.id, type.id));
    await tx.update(measures).set({ better: "higher" }).where(eq(measures.businessFunctionId, functionId));
    await tx.update(routines).set({ ownerRole: null, name: "Renamed" }).where(eq(routines.id, owned!.id));
    for (const statement of migration.split("--> statement-breakpoint").slice(3)) await tx.execute(sql.raw(statement));
  });
  expect(choiceFieldsOf(await article())).toEqual(expected);
  expect(await improvesWhenHigher(lab.db, companyId, functionId, "processing-time-pinned")).toBe(false);
  expect(await improvesWhenHigher(lab.db, companyId, functionId, "average-position-in-search")).toBe(false);
  const [restored] = await lab.db.select().from(routines).where(eq(routines.id, owned!.id));
  expect(restored!.ownerRole).toBe("editor");
  await lab.db.transaction((tx) =>
    changeWorkDefinition(
      tx,
      companyId,
      functionId,
      { kind: "user", id: lab.operator.id },
      {
        action: "apply",
        typeId: type.id,
        expectedVersion: 1,
        reason: "Stop tracking this choice",
        fields: type.fields.filter((f) => !f.choice),
      },
    ),
  );
  expect(choiceFieldsOf(await article())).toEqual([]);
});

it("binds a hire to the required role even after a rename, without claiming manual or reassigned work", async () => {
  const { companyId, functionId } = teams[0]!;
  const [fn] = await lab.db.select().from(businessFunctions).where(eq(businessFunctions.id, functionId));
  const lead = fn!.leadAgentId!;
  const hires = lab.services.solutions.roleHires;
  const prepared = await hires.prepare(companyId, lead, "writer");
  const writer = await anAgentInEnvironment(lab, companyId, null);
  const actor = { kind: "user" as const, id: lab.operator.id };
  const create = (name: string, ownerRole?: string, agentId?: string) =>
    lab.db.transaction((tx) =>
      lab.services.routines.createWithin(
        tx,
        companyId,
        RoutineCreate.parse({
          businessFunctionId: functionId,
          name,
          taskTitle: "Review the results",
          agentId,
        }),
        actor,
        ownerRole ? { ownerRole } : {},
      ),
    );
  const intended = await create("Original", "writer");
  await lab.db.update(routines).set({ name: "Renamed assignment" }).where(eq(routines.id, intended.id));
  const manual = await create("Original");
  const reassigned = await create("Reassigned", "writer", lead);
  expect((await lab.services.routines.runNow(companyId, intended.id, actor)).taskId).toBeNull();
  await lab.db.transaction((tx) => hires.applyWithin(tx, companyId, writer.id, prepared));
  const assigned = async (id: string) => (await lab.db.select().from(routines).where(eq(routines.id, id)))[0]!.agentId;
  expect(await assigned(intended.id)).toBe(writer.id);
  expect(await assigned(manual.id)).toBeNull();
  expect(await assigned(reassigned.id)).toBe(lead);
});

it("uses the underlying measure for a differently named KPI and inherits direction on successors", async () => {
  const { companyId, functionId } = teams[1]!;
  const input = {
    name: "Delay",
    source: "agent",
    from: "Inspections",
    unit: "percent",
    meaning: { question: "How many units were delayed?", subject: "work_product", reading: "cumulative_snapshot" },
  };
  const define = (extra: Record<string, unknown>) =>
    lab.services.facts.define(companyId, functionId, MeasureDefine.parse({ ...input, ...extra }));
  const first = await define({ key: "delays", better: "lower" });
  await lab.services.kpis.define(
    companyId,
    functionId,
    KpiDefine.parse({
      key: "delay-rate",
      name: "Delay rate",
      measureId: first.id,
      calculation: { kind: "weighted_percentage", unit: "percent", timezone: "UTC" },
    }),
  );
  expect(await improvesWhenHigher(lab.db, companyId, functionId, "delay-rate")).toBe(false);
  const second = await define({ key: "delays-v2", predecessorMeasureId: first.id });
  expect(second.better).toBe("lower");
  const third = await define({ key: "on-time", predecessorMeasureId: second.id, better: "higher" });
  expect(third.better).toBe("higher");
  expect(await improvesWhenHigher(lab.db, companyId, functionId, second.key)).toBe(false);
});
