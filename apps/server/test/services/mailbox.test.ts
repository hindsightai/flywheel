import { expect, it } from "vitest";
import { projectMailbox } from "../../src/services/mailbox";
import type { Inbox, WaitingQueue } from "@hindsight-os/shared";

it("counts distinct decisions, merges a setup sign-in, and separates warnings", () => {
  const question = (id: string, setup: boolean) => ({ kind: "question", task: { id: "task" }, interaction: { id, payload: { setup } }, since: "2026-12-01" });
  const decisions = [question("one", true), question("two", false), { kind: "access_request", request: { id: "login", taskId: "task" } }, { kind: "budget_incident", since: "2026-12-01", incident: { id: "budget", thresholdKind: "warn" } }];
  const inbox = { decisions, items: [], unreadCount: 0 } as unknown as Inbox;
  const result = projectMailbox(inbox, {groups: [], changeRequestedTaskIds: []} satisfies WaitingQueue);
  expect(result.needsActionCount).toBe(2);
  expect(result.rows.find(row => row.key === "question:one")?.access?.id).toBe("login");
  expect(result.rows.find(row => row.key === "budget_incident:budget")?.view).toBe("updates");
});
