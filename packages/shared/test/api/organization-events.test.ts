import { eventTaskId, OrganizationEvent, plainSummary } from "../../src/api/organization-events";

const id = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const task = { id, identifier: "ACME-1", title: "Write the post", status: "todo", businessFunctionId: null, fromRoutine: false };

describe("plainSummary", () => {
  it("takes the first line with no Markdown marks and keeps the text of a link", () => {
    expect(plainSummary("\n## Draft **ready** for [review](https://example.com)\nMore")).toBe("Draft ready for review");
  });

  it("drops a list mark and inline code", () => {
    expect(plainSummary("- Ran `npm test` and it passed")).toBe("Ran npm test and it passed");
  });

  it("cuts at a word and adds an ellipsis past 140 characters", () => {
    const summary = plainSummary("alpha ".repeat(40));
    expect(summary.length).toBeLessThanOrEqual(140);
    expect(summary.endsWith("alpha…")).toBe(true);
  });

  it("answers an empty string for an empty body", () => {
    expect(plainSummary("   \n\n")).toBe("");
  });
});

describe("OrganizationEvent", () => {
  it("reads a task event and refuses an unknown version", () => {
    const event = { v: 1, id: "a", companyId: id, at: "2026-11-07T12:00:00.000Z", forYou: true, type: "task.created", task, by: { kind: "user", id, name: "Chris" } };
    const parsed = OrganizationEvent.parse(event);
    expect(eventTaskId(parsed)).toBe(id);
    expect(OrganizationEvent.safeParse({ ...event, v: 2 }).success).toBe(false);
  });

  it("names the task of a work product event by its task id", () => {
    const parsed = OrganizationEvent.parse({ v: 1, id: "b", companyId: id, at: "2026-11-07T12:00:00.000Z", forYou: true, type: "work_product.stage_changed", workProduct: { id, title: "Post", businessFunctionId: null }, stage: null, change: "moved", taskId: null, by: { kind: null, id: null, name: null } });
    expect(eventTaskId(parsed)).toBeNull();
  });
});
