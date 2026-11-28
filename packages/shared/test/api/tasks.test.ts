import {
  TaskCommentPatch,
  TaskCreate,
  TaskIdentifier,
  TaskListQuery,
  TaskPatch,
  TaskRelationCreate,
  ThreadItem,
} from "../../src/api/tasks";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

describe("TaskCreate", () => {
  it("defaults description, status (todo), priority, assignee, project, parent, due date, function, type and fields", () => {
    expect(TaskCreate.parse({ title: "Write the script" })).toEqual({
      title: "Write the script",
      description: "",
      status: "todo",
      priority: 0,
      assignee: null,
      projectId: null,
      parentTaskId: null,
      dueDate: null,
      businessFunctionId: null,
      deliverableTypeId: null,
      fields: {},
      workProductId: null,
      documentIds: [],
    });
  });

  it("takes at most 20 attached documents", () => {
    const ids = Array.from({ length: 21 }, (_, n) => `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f${String(n).padStart(2, "0")}`);
    expect(TaskCreate.safeParse({ title: "x", documentIds: ids.slice(0, 20) }).success).toBe(true);
    expect(TaskCreate.safeParse({ title: "x", documentIds: ids }).success).toBe(false);
    expect(TaskPatch.safeParse({ documentIds: [] }).success).toBe(true);
    expect(TaskPatch.safeParse({ documentIds: ids }).success).toBe(false);
  });

  it("rejects a priority outside 0-4, an unknown status, and a bad due date", () => {
    expect(TaskCreate.safeParse({ title: "x", priority: 5 }).success).toBe(false);
    expect(TaskCreate.safeParse({ title: "x", priority: 1.5 }).success).toBe(false);
    expect(TaskCreate.safeParse({ title: "x", status: "paused" }).success).toBe(false);
    expect(TaskCreate.safeParse({ title: "x", dueDate: "tomorrow" }).success).toBe(false);
    expect(TaskCreate.safeParse({ title: "x", priority: 4, status: "done", dueDate: "2026-11-01" }).success).toBe(true);
  });
});

describe("TaskPatch", () => {
  it("requires at least one field, forbids the identifier, and accepts nulls for assignee, project, parent, and due date", () => {
    expect(TaskPatch.safeParse({}).success).toBe(false);
    expect(TaskPatch.safeParse({ identifier: "OPS-9" }).success).toBe(false);
    expect(TaskPatch.parse({ assignee: null, projectId: null, parentTaskId: null, dueDate: null })).toEqual({
      assignee: null,
      projectId: null,
      parentTaskId: null,
      dueDate: null,
    });
  });
});

describe("TaskIdentifier", () => {
  it("accepts KEY-N and rejects other shapes", () => {
    expect(TaskIdentifier.parse("OPS-12")).toBe("OPS-12");
    expect(TaskIdentifier.parse("ACMEVI-1")).toBe("ACMEVI-1");
    for (const bad of ["ops-12", "OPS-0", "OPS12", "OPS-", "O-1", "OPS-01"]) expect(TaskIdentifier.safeParse(bad).success, bad).toBe(false);
  });
});

describe("TaskListQuery", () => {
  it("accepts a single or repeated status, coerces limit, and parses the assignee as an actor", () => {
    expect(TaskListQuery.parse({})).toEqual({ limit: 50 });
    expect(TaskListQuery.parse({ status: "todo" }).status).toEqual(["todo"]);
    expect(TaskListQuery.parse({ status: ["todo", "done"], limit: "10" })).toMatchObject({ status: ["todo", "done"], limit: 10 });
    expect(TaskListQuery.parse({ assignee: `agent:${ID}` }).assignee).toEqual({ kind: "agent", id: ID });
    expect(TaskListQuery.safeParse({ assignee: "robot:x" }).success).toBe(false);
    expect(TaskListQuery.safeParse({ assignee: `agent:${ID.toUpperCase()}` }).success).toBe(false);
    expect(TaskListQuery.safeParse({ status: "nope" }).success).toBe(false);
    expect(TaskListQuery.safeParse({ limit: 500 }).success).toBe(false);
    expect(TaskListQuery.safeParse({ q: "   " }).success).toBe(false);
  });
});

describe("TaskRelationCreate", () => {
  it("accepts the three kinds only", () => {
    expect(TaskRelationCreate.parse({ relatedTaskId: ID, kind: "blocks" }).kind).toBe("blocks");
    expect(TaskRelationCreate.safeParse({ relatedTaskId: ID, kind: "parent" }).success).toBe(false);
  });
});

describe("ThreadItem", () => {
  it("discriminates comments from activity", () => {
    const comment = { id: ID, companyId: ID, taskId: ID, author: null, body: "hi", createdAt: "2026-10-18T00:00:00.000Z", updatedAt: "2026-10-18T00:00:00.000Z", editedAt: null, sourceTrust: null };
    const activity = { id: ID, companyId: ID, taskId: ID, actor: { kind: "user", id: ID }, kind: "status_changed", data: { before: "todo", after: "done" }, createdAt: "2026-10-18T00:00:00.000Z" };
    expect(ThreadItem.parse({ type: "comment", comment }).type).toBe("comment");
    expect(ThreadItem.parse({ type: "activity", activity }).type).toBe("activity");
    expect(ThreadItem.safeParse({ type: "note", comment }).success).toBe(false);
  });
});

describe("TaskCommentPatch", () => {
  it("requires a non-blank body and nothing else", () => {
    expect(TaskCommentPatch.safeParse({ body: "   " }).success).toBe(false);
    expect(TaskCommentPatch.safeParse({ body: "ok", author: { kind: "user", id: ID } }).success).toBe(false);
    expect(TaskCommentPatch.parse({ body: " ok " })).toEqual({ body: "ok" });
  });
});
