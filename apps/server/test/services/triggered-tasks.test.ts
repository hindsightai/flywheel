import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Executor } from "@hindsight-os/db";
import { SYSTEM_ACTOR, type Task } from "@hindsight-os/shared";
import { describe, expect, it, vi } from "vitest";
import { factsDescription, openTriggeredTask, type TriggeredTask } from "../../src/services/triggered-tasks";
import { expectFactLines } from "../support/fact-lines";

const tx = {} as Executor;

function fakes() {
  const createWithin = vi.fn(async () => ({ id: "task-1" }) as Task);
  const enqueue = vi.fn(async () => null);
  return { createWithin, enqueue, deps: { tasks: { createWithin }, wakes: { enqueue } } as unknown as Parameters<typeof openTriggeredTask>[1] };
}

const input = (over: Partial<TriggeredTask> = {}): TriggeredTask => ({ companyId: "org-1", businessFunctionId: "fn-1", agentId: "agent-1", title: "A task", start: { wake: "assigned" }, facts: [["Test id", "t-1"]], skill: "changing-the-plan", ...over });

describe("a task that the server starts", () => {
  it("writes 1 list item for each fact, a list as items, a text of many lines as a quote, and the skill last", () => {
    const text = factsDescription([["Test id", "t-1"], ["Readout to today", ["question: median 41, 6 pieces", "statement: no median yet, 0 pieces"]], ["Note of the person", "Use short pages.\n\nAsk me first."], ["Past reports", "none"]], "changing-the-plan");
    expect(text.split("\n")).toEqual(["- Test id: t-1", "- Readout to today:", "  - question: median 41, 6 pieces", "  - statement: no median yet, 0 pieces", "- Note of the person:", "  > Use short pages.", "  >", "  > Ask me first.", "- Past reports: none", "- Skill: changing-the-plan"]);
    expectFactLines(text, "changing-the-plan");
  });

  it("creates a task that starts now as todo, signed by the server, and wakes the agent", async () => {
    const { createWithin, enqueue, deps } = fakes();
    const task = await openTriggeredTask(tx, deps, input());
    expect(task.id).toBe("task-1");
    expect(createWithin).toHaveBeenCalledTimes(1);
    const [, companyId, create, actor, extra] = createWithin.mock.calls[0] as unknown as [Executor, string, Record<string, unknown>, unknown, Record<string, unknown>];
    expect(companyId).toBe("org-1");
    expect(create).toMatchObject({ title: "A task", status: "todo", description: "- Test id: t-1\n- Skill: changing-the-plan", assignee: { kind: "agent", id: "agent-1" }, businessFunctionId: "fn-1" });
    expect(actor).toBeNull();
    expect(extra).toMatchObject({ silentAssign: true, createdBy: SYSTEM_ACTOR });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect((enqueue.mock.calls[0] as unknown as [Executor, Record<string, unknown>])[1]).toMatchObject({ companyId: "org-1", agentId: "agent-1", reason: "assigned", taskId: "task-1", detail: "task-1", requestedBy: SYSTEM_ACTOR });
  });

  it("sets openedWith for a wake reason of its own, and sets none for assigned", async () => {
    const plain = fakes();
    await openTriggeredTask(tx, plain.deps, input());
    expect((plain.createWithin.mock.calls[0] as unknown as unknown[])[4]).not.toHaveProperty("openedWith");
    const ended = fakes();
    await openTriggeredTask(tx, ended.deps, input({ start: { wake: "goal_ended" } }));
    expect((ended.createWithin.mock.calls[0] as unknown as unknown[])[4]).toMatchObject({ openedWith: "goal_ended" });
    expect((ended.enqueue.mock.calls[0] as unknown as [Executor, Record<string, unknown>])[1]).toMatchObject({ reason: "goal_ended" });
  });

  it("creates a task that starts later as scheduled, with its start time and no wake", async () => {
    const { createWithin, enqueue, deps } = fakes();
    const at = new Date("2026-12-01T09:00:00Z");
    await openTriggeredTask(tx, deps, input({ start: { at } }));
    const call = createWithin.mock.calls[0] as unknown as [Executor, string, Record<string, unknown>, unknown, Record<string, unknown>];
    expect(call[2]).toMatchObject({ status: "scheduled" });
    expect(call[4]).toMatchObject({ startsAt: at });
    expect(call[4]).not.toHaveProperty("openedWith");
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("passes the links to the task as they are", async () => {
    const { createWithin, deps } = fakes();
    const links = { goalId: "goal-1", resultOfWorkProductId: "wp-1", resultOffsetHours: 48, reflectsOnWorkProductId: "wp-2", noteSourceId: "note-1" };
    await openTriggeredTask(tx, deps, input({ links }));
    expect((createWithin.mock.calls[0] as unknown as unknown[])[4]).toMatchObject(links);
  });
});

/** Each file that signs a task as the server, with its reason. A new file needs a reason here. */
const SIGNS_AS_THE_SERVER: Record<string, string> = {
  "services/solutions.ts": "The setup tasks. The entry wrote the title and the description, and nobody is assigned.",
  "services/triggered-tasks.ts": "Each task that the server starts for an agent.",
};

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../../src");
const sources = () => (readdirSync(SRC, { recursive: true, encoding: "utf8" }) as string[]).filter((file) => file.endsWith(".ts")).map((file) => ({ file, text: readFileSync(join(SRC, file), "utf8") }));

describe("who writes the text of a task that the server starts", () => {
  it("only the listed files sign a task as the server", () => {
    expect(sources().filter(({ text }) => text.includes("createdBy: SYSTEM_ACTOR")).map(({ file }) => file).sort()).toEqual(Object.keys(SIGNS_AS_THE_SERVER).sort());
  });

  it("only the task service calls openTriggeredTask", () => {
    expect(sources().filter(({ text }) => text.includes("openTriggeredTask(")).map(({ file }) => file).sort()).toEqual(["services/tasks.ts", "services/triggered-tasks.ts"]);
  });
});
