import { it, expect } from "vitest";
import { createTestContext } from "../support/harness";
import { createCompany, boundAgent, startRun } from "../support/fixtures";
import { tasks, workProducts, newId } from "@hindsightai/db";
import { eq } from "drizzle-orm";
import { assignmentPhase } from "../../src/repos/runs";

it("starts one task with zero products and resumes without a draft after flag rollback", async () => {
 const lab = await createTestContext({singleOwner:true,assignmentDelivery:true},{databaseSuffix:"delivery"});
 try {
  const {id} = await createCompany(lab);
  const made = await lab.services.solutions.instantiate(id,"start-from-nothing",{
    name:"Field kit",want:"Give visiting technicians a map and a separate checklist.",variables:{}
  },{kind:"user",id:lab.operator.id});
  const [task] = await lab.db.select().from(tasks).where(eq(tasks.id,made.taskIds[0]!));
  expect(task!.workProductId).toBeNull();
  expect(await lab.db.select().from(workProducts).where(eq(workProducts.companyId,id))).toEqual([]);
  expect(await assignmentPhase(lab.db,id,task!.id)).toMatchObject({kind:"owner"});
  const by = {kind:"agent" as const,id:made.agentIds[0]!};
  const finish = () => lab.db.transaction(tx=>lab.services.tasks.doneWithin(tx,id,task!.id,"Ready",by));
  await expect(finish()).rejects.toThrow(/delivery/i);
 } finally {await lab.close();}
},60000);
