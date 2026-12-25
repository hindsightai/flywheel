import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { agents, documentRevisions, newId, taskActivity } from "@hindsightai/db";
import { createTestContext, type TestContext } from "../support/harness";
import { createCompany } from "../support/fixtures";
import { findDocumentByOwnerKey, listRevisions } from "../../src/repos/documents";
import { ASSIGNMENT_CHARTER, LEGACY_ASSIGNMENT_CHARTER } from "../../scripts/legacy-charters";
import { convertCharters } from "../../scripts/convert-charters";

let lab: TestContext;
beforeAll(async () => { lab = await createTestContext({}, { databaseSuffix: "charterconversion" }); }, 120_000);
beforeEach(async () => { await lab.reset(); });
afterAll(async () => { await lab.close(); });

async function fixture(body = ASSIGNMENT_CHARTER) {
  const { id: companyId } = await createCompany(lab);
  const actor = { kind: "user" as const, id: lab.operator.id };
  const made = await lab.services.solutions.instantiate(companyId, "answer-support-tickets", { name: "Help", variables: {} }, actor);
  const agentId = made.agentIds[0]!;
  const doc = (await findDocumentByOwnerKey(lab.db, companyId, "agent", agentId, "charter"))!;
  const history = () => listRevisions(lab.db, companyId, doc.id);
  const charter = async () => (await lab.db.select().from(agents).where(eq(agents.id, agentId)))[0]!.charter;
  const expected = await charter();
  await lab.db.update(agents).set({ charter: body }).where(eq(agents.id, agentId));
  await lab.db.update(documentRevisions).set({ body }).where(eq(documentRevisions.id, doc.currentRevisionId!));
  return { companyId, agentId, history, charter, expected, task: made.taskIds[0]!,
    edit: (charter: string) => lab.services.agents.patch(companyId, agentId, { charter }, actor),
    convert: (mode?: "apply" | { restore: string }) => convertCharters(lab.db, companyId, made.businessFunctionId, mode) };
}

it.each([ASSIGNMENT_CHARTER, LEGACY_ASSIGNMENT_CHARTER])("converts an untouched original once and can restore it (%#)", async body => {
  const f = await fixture(body);
  expect(await convertCharters(lab.db, f.companyId, newId(), "apply")).toEqual([]);
  expect(await f.convert()).toMatchObject([{ action: "convert", agentId: f.agentId }]);
  expect(await f.history()).toHaveLength(1);
  const [change] = await f.convert("apply");
  expect(await f.charter()).toBe(f.expected);
  expect(await f.convert("apply")).toMatchObject([{ action: "history" }]);
  expect(await f.history()).toMatchObject([{ id: change!.newRevisionId, body: f.expected }, { id: change!.oldRevisionId, body }]);
  await f.convert({ restore: change!.newRevisionId! });
  expect(await f.charter()).toBe(body);
  expect(await f.history()).toHaveLength(3);
  await f.convert("apply");
  expect(await f.history()).toHaveLength(3);
});

it("protects later edits and reverted histories", async () => {
  const f = await fixture();
  const [change] = await f.convert("apply");
  await f.edit("My responsibility");
  await f.convert({ restore: change!.newRevisionId! });
  expect(await f.charter()).toBe("My responsibility");
  await f.edit(ASSIGNMENT_CHARTER);
  expect(await f.convert("apply")).toMatchObject([{ action: "history" }]);
});

it("requires both the cache and the original assignment, even for identical text", async () => {
  const f = await fixture();
  await lab.db.update(agents).set({ charter: "Local" }).where(eq(agents.id, f.agentId));
  expect(await f.convert("apply")).toMatchObject([{ action: "mismatch" }]);
  await lab.db.update(agents).set({ charter: ASSIGNMENT_CHARTER }).where(eq(agents.id, f.agentId));
  await lab.db.update(taskActivity).set({ data: {} }).where(eq(taskActivity.taskId, f.task));
  expect(await f.convert("apply")).toMatchObject([{ action: "ownership" }]);
  expect(await f.history()).toHaveLength(1);
});

it("allows an operator edit to win a race with apply", async () => {
  const f = await fixture();
  expect(await f.convert()).toMatchObject([{ action: "convert" }]);
  await Promise.all([f.edit("Keep this change"), f.convert("apply")]);
  expect(await f.charter()).toBe("Keep this change");
  expect((await f.history())[0]?.body).toBe("Keep this change");
});

it("leaves an initial custom charter alone even when it contains a complete old default", async () => {
  const f = await fixture(ASSIGNMENT_CHARTER + "\nAn extra responsibility.");
  expect(await f.convert("apply")).toMatchObject([{ action: "custom" }]);
  expect(await f.history()).toHaveLength(1);
});
