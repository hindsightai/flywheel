import type { ActivityRow } from "../../src/repos/task-activity";
import type { CommentRow } from "../../src/repos/task-comments";
import { mergeThread, normalizeRelation } from "../../src/services/tasks";

const comment = (id: string, at: number): CommentRow => ({
  id,
  companyId: "c",
  taskId: "t",
  assignmentAction: null, mailKind: null, replyTo: null, sharedDocument: null, deliveredWork: null,
  authorKind: "user",
  authorId: "u",
  body: `body ${id}`,
  sourceTrust: null,
  createdAt: new Date(at),
  updatedAt: new Date(at),
  editedAt: null,
});
const activity = (id: string, at: number, kind: ActivityRow["kind"] = "status_changed"): ActivityRow => ({
  id,
  companyId: "c",
  taskId: "t",
  actorKind: "user",
  actorId: "u",
  kind,
  data: {},
  createdAt: new Date(at),
});
// `mergeThread` merges comments and activity only; Task 5 adds the `interaction` member of the union, which never comes from here.
const describeItems = (items: ReturnType<typeof mergeThread>) =>
  items.map((item) => (item.type === "comment" ? `comment:${item.comment.id}` : item.type === "activity" ? `activity:${item.activity.id}` : `interaction:${item.interaction.id}`));

describe("mergeThread", () => {
  it("orders by time ascending and breaks a same-timestamp tie by id ascending across both kinds", () => {
    // "00" is newest by time but lowest by id: time wins; the three rows at 1000 fall back to id order.
    const items = mergeThread([comment("02", 1000), comment("00", 2000)], [activity("03", 1000), activity("01", 1000)]);
    expect(describeItems(items)).toEqual(["activity:01", "comment:02", "activity:03", "comment:00"]);
  });

  it("suppresses commented rows because the comment itself is rendered", () => {
    const items = mergeThread([comment("02", 1000)], [activity("01", 1000, "created"), activity("03", 1000, "commented")]);
    expect(describeItems(items)).toEqual(["activity:01", "comment:02"]);
  });

  it("marks a status change the answer wrote in its own transaction, and no other", () => {
    const items = mergeThread([], [activity("01", 1000), activity("02", 1000, "question_answered"), activity("03", 2000)]);
    const marks = items.flatMap((item) => (item.type === "activity" ? [`${item.activity.id}:${item.activity.data.byAnswer === true}`] : []));
    expect(marks).toEqual(["01:true", "03:false"]);
  });
});

describe("normalizeRelation", () => {
  it("never swaps the ends of a directional blocks relation", () => {
    expect(normalizeRelation("b", "a", "blocks")).toEqual({ taskId: "b", relatedTaskId: "a" });
    expect(normalizeRelation("a", "b", "blocks")).toEqual({ taskId: "a", relatedTaskId: "b" });
  });

  it("stores symmetric kinds once with the lower id first", () => {
    for (const kind of ["relates_to", "duplicates"] as const) {
      expect(normalizeRelation("b", "a", kind)).toEqual({ taskId: "a", relatedTaskId: "b" });
      expect(normalizeRelation("a", "b", kind)).toEqual({ taskId: "a", relatedTaskId: "b" });
    }
  });
});

