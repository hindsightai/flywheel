import { newId } from "@hindsight-os/db";
import { setUpArticleStages } from "../support/article-stages";
import { startRun, boundAgent, createTask } from "../support/fixtures";

const team = setUpArticleStages();
it("characterizes the cross-task review and stale-writing boundaries", async () => {
  await team.articleStages();
  const { ctx, companyId, writer } = team;
  const { workProduct: work } = await team.anArticle("Client report");
  const [task] = await team.tasksOf(work.id);
  const run = await startRun(ctx, companyId, writer.id, task!.id);
  const key = boundAgent(
    (writer as typeof writer & { apiKey: { token: string } }).apiKey.token,
    run.id,
  );
  const write = (body: string) =>
    ctx.request(
      "PUT",
      "/api/v1/agents/me/deliverable",
      { workProductId: work.id, body, note: "Update the report" },
      key,
    );
  const prior = "Send the report Monday.";
  expect((await write(prior)).status).toBe(200);
  const documentId = (await ctx.services.workProducts.get(companyId, work.id))
    .deliverable!.documentId;
  const support = await createTask(ctx, companyId, {
    title: "Prepare report charts",
    parentTaskId: task!.id,
    assignee: { kind: "agent", id: writer.id },
  });
  const request = (id: string) =>
    ctx.services.interactions.requestFromAgent(
      companyId,
      writer.id,
      id,
      null,
      {
        title: "Approve the report",
        subject: {
          kind: "document",
          title: work.title,
          documentId,
          body: prior,
          previousBody: null,
        },
      },
      {
        draft: {
          subject: "Approve the report",
          body: "Please review it.",
          deliveryKey: newId(),
        },
      },
    );
  const standard = await request(task!.id);
  const secondary = await request(support.id);
  const path = (id: string) =>
    `/api/v1/companies/${companyId}/interactions/${id}/document-review`;
  const { target } = await (await ctx.request("GET", path(standard.id))).json();
  expect(target.documentId).toBe(documentId);
  expect(secondary.requestThreadId).not.toBe(standard.requestThreadId);
  expect(await (await ctx.request("GET", path(secondary.id))).json()).toEqual({
    target: null,
  });
  const submitted = await ctx.request("POST", path(standard.id), {
    submissionId: newId(),
    attemptId: target.attemptId,
    revisionId: target.revisionId,
    outcome: "request_revision",
    body: "Send the report Friday.",
    comments: [],
  });
  expect(submitted.status, await submitted.clone().text()).toBe(200);
  expect(
    (await ctx.services.workProducts.get(companyId, work.id)).deliverable!.body,
  ).toContain("Friday");
  const stale = await write(prior + " Chart attached.");
  expect(stale.status, await stale.clone().text()).toBe(200);
  expect(
    (await ctx.services.workProducts.get(companyId, work.id)).deliverable!.body,
  ).toBe("Send the report Monday. Chart attached.");
});
