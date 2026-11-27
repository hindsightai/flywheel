import { eq } from "drizzle-orm";
import { workProducts } from "@hindsight-os/db";
import { FIRST_TASK } from "../support/fixtures";
import type { TestContext } from "../support/harness";
import { waitingToGoOut } from "../../src/repos/work-product-reads";
import type { StageRow } from "../../src/repos/work-products";
import { changeGoesBackTo, earlierStagesOf } from "../../src/services/stage-graph";
import { setUpArticleStages } from "../support/article-stages";

const t = setUpArticleStages();
let ctx: TestContext, companyId: string, writer: { id: string }, editor: { id: string }, functionId: string, articleTypeId: string, ticketTypeId: string;
beforeEach(() => ({ ctx, companyId, writer, editor, functionId, articleTypeId, ticketTypeId } = t));
const { by, stagesFor, articleStages, anArticle, done, wouldSendOut } = t;

describe("the work products that wait to go out", () => {
  it("counts a work product in a last stage with an owner until it is out, and no work product of an earlier stage", async () => {
    await stagesFor(articleTypeId, "owned-last", [{ key: "draft", name: "Draft", ownerAgentId: writer.id }, { key: "upload", name: "Upload", ownerAgentId: editor.id, isTerminal: true }], [["draft", "upload"]]);
    const { workProduct, openedTask: draft } = await anArticle();
    await anArticle("Second");
    expect(await waitingToGoOut(ctx.db, companyId, functionId)).toBe(0);
    const upload = (await done(draft!.id))!.openedTask!;
    expect(await waitingToGoOut(ctx.db, companyId, functionId)).toBe(1);
    await done(upload.id);
    expect((await ctx.db.select().from(workProducts).where(eq(workProducts.id, workProduct.id)))[0]!.sentOutAt).not.toBeNull();
    expect(await waitingToGoOut(ctx.db, companyId, functionId)).toBe(0);
  });
});

describe("wouldSendOut", () => {
  it("is true only for the last task before a PRODUCES terminal stage", async () => {
    await articleStages();
    const { workProduct, openedTask } = await anArticle();
    expect(await wouldSendOut(openedTask!.id)).toBe(false);
    const review = (await done(openedTask!.id))!.openedTask!;
    expect(await wouldSendOut(review.id)).toBe(true);
    // A second open task means this done does not move the work product.
    const extra = await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "Check the links", description: "", status: "todo", priority: 0, assignee: null, projectId: null, parentTaskId: null, dueDate: null, businessFunctionId: functionId }, by(), { workProduct: { id: workProduct.id, stageId: null } }),
    );
    expect(await wouldSendOut(review.id)).toBe(false);
    expect(await wouldSendOut(extra.id)).toBe(false);
  });

  it("is false for a TRACKS type", async () => {
    await stagesFor(ticketTypeId, "ticket-stages", [{ key: "open", name: "Open", ownerAgentId: editor.id }, { key: "closed", name: "Closed", isTerminal: true }], [["open", "closed"]]);
    const created = await ctx.db.transaction((tx) => ctx.services.workProducts.createWithin(tx, { companyId, functionId, typeId: ticketTypeId, title: "Login fails", source: "person", by: by(), task: FIRST_TASK, scheduled: null }));
    expect(await wouldSendOut(created.openedTask!.id)).toBe(false);
  });

  it("is false for a one-off task", async () => {
    const task = await ctx.db.transaction((tx) =>
      ctx.services.tasks.createWithin(tx, companyId, { title: "One-off", description: "", status: "todo", priority: 0, assignee: null, projectId: null, parentTaskId: null, dueDate: null }, by()),
    );
    expect(await wouldSendOut(task.id)).toBe(false);
  });
});

describe("the stage that a change request goes back to", () => {
  const stage = (key: string, ownerAgentId: string | null, position: number) => ({ id: `id-${key}`, key, name: key, ownerAgentId, position }) as StageRow;
  const graph = { stages: [stage("brief", "researcher", 0), stage("outline", "editor", 1), stage("draft", "writer", 2), stage("review", "reviewer", 3)], edges: [] };

  it("lists the earlier stages, nearest first", () => {
    expect(earlierStagesOf(graph, "id-review").map((row) => row.key)).toEqual(["draft", "outline", "brief"]);
    expect(earlierStagesOf(graph, "id-brief")).toEqual([]);
    expect(earlierStagesOf(graph, "id-gone")).toEqual([]);
  });

  it("gives the nearest earlier stage that the reworker owns", () => {
    expect(changeGoesBackTo(graph, "id-review", "editor")?.key).toBe("outline");
  });

  it("gives the stage before when the reworker owns no earlier stage, and when nobody reworks", () => {
    expect(changeGoesBackTo(graph, "id-review", "reviewer")?.key).toBe("draft");
    expect(changeGoesBackTo(graph, "id-review", null)?.key).toBe("draft");
  });

  it("gives null for the first stage", () => {
    expect(changeGoesBackTo(graph, "id-brief", "researcher")).toBeNull();
  });
});
