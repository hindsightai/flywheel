import { it, expect } from "vitest";
import { createTestContext } from "../support/harness";
import { createCompany } from "../support/fixtures";
import { tasks } from "@hindsightai/db";
import { eq } from "drizzle-orm";

it("legacy completion checks one revision even when two items were requested", async () => {
  const lab = await createTestContext({ singleOwner: true, assignmentDelivery: false }, { databaseSuffix: "delivery" });
  try {
    const { id } = await createCompany(lab);
    const made = await lab.services.solutions.instantiate(
      id,
      "start-from-nothing",
      {
        name: "Field kit",
        want: "Save two separate references for the field team.",
        variables: {},
      },
      { kind: "user", id: lab.operator.id },
    );
    const [task] = await lab.db.select().from(tasks).where(eq(tasks.id, made.taskIds[0]!));
    const by = { kind: "agent" as const, id: made.agentIds[0]! };
    await lab.db.transaction((tx) =>
      lab.services.documents.upsertWithin(
        tx,
        id,
        {
          ownerKind: "work_product",
          ownerId: task!.workProductId!,
          key: "deliverable",
          title: "Map",
          body: "North gate.",
          summary: "Initial",
        },
        by,
        { taskId: task!.id, baseRevisionId: null },
      ),
    );
    await lab.db.transaction((tx) => lab.services.tasks.doneWithin(tx, id, task!.id, "Ready", by));
    expect((await lab.services.workProducts.list(id, { library: true, limit: 10 })).items).toHaveLength(1);
  } finally {
    await lab.close();
  }
});
