import { workProduct } from "@/components/teams/test-fixtures";
import { setupCounts } from "../../../src/components/teams/setup-progress";

/** The queue holds a setup request on this task. */
const owed = { waiting: new Set([workProduct().id]) };

/** Each setup task is in one state at most. The request wins over the status, and a cancelled task is in none. */
describe("setupCounts", () => {
  it.each([
    ["a blocked task with a request counts once, as waits on you", workProduct({ status: "blocked" }), owed, { settled: 0, waitsOnYou: 1, agentOnIt: 0, blocked: 0, total: 1 }],
    ["an open task with no request and no agent counts in the total only", workProduct(), {}, { settled: 0, waitsOnYou: 0, agentOnIt: 0, blocked: 0, total: 1 }],
    ["a task an agent moves counts as an agent on it", workProduct({ status: "in_progress", assignee: { kind: "agent", id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f71" } }), {}, { settled: 0, waitsOnYou: 0, agentOnIt: 1, blocked: 0, total: 1 }],
    ["a done task counts as settled", workProduct({ status: "done", completedAt: "2026-10-28T09:00:00.000Z" }), owed, { settled: 1, waitsOnYou: 0, agentOnIt: 0, blocked: 0, total: 1 }],
    ["a cancelled task counts nowhere", workProduct({ status: "cancelled" }), owed, { settled: 0, waitsOnYou: 0, agentOnIt: 0, blocked: 0, total: 0 }],
  ])("%s", (_name, item, context, expected) => {
    expect(setupCounts([item], context)).toEqual(expected);
  });

  /** Part 1: a request that holds nothing is not setup the person owes. It is under "Ways to do better". */
  it("leaves an optional setup task out of every count", () => {
    const optional = workProduct({ setupOptional: true });
    expect(setupCounts([optional], owed)).toEqual({ settled: 0, waitsOnYou: 0, agentOnIt: 0, blocked: 0, total: 0 });
  });
});
