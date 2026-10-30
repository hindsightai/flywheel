import { workProduct } from "@/components/teams/test-fixtures";
import { setupCounts } from "./setup-progress";

const ask = { verb: "do", instruction: "Sign in.", confirmLabel: "Done" } as const;
const blockedTask = { taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f61", taskIdentifier: "ACME-1", taskTitle: "Read", taskStatus: "blocked", role: "work", assignee: null, blocked: null } as const;

/** Each work item is in one state at most. The ask wins over the task, and a cancelled item is in none. */
describe("setupCounts", () => {
  it.each([
    ["an item with an ask and a blocked task counts once, as waits on you", workProduct({ asks: ask, tasks: [blockedTask] }), { settled: 0, waitsOnYou: 1, agentOnIt: 0, blocked: 0, total: 1 }],
    ["an open item with no ask and no task counts in the total only", workProduct(), { settled: 0, waitsOnYou: 0, agentOnIt: 0, blocked: 0, total: 1 }],
    ["a cancelled item counts nowhere", workProduct({ status: "cancelled", asks: ask }), { settled: 0, waitsOnYou: 0, agentOnIt: 0, blocked: 0, total: 0 }],
  ])("%s", (_name, item, expected) => {
    expect(setupCounts([item])).toEqual(expected);
  });
});
