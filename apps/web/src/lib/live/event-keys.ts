import type { QueryKey } from "@tanstack/react-query";
import type { EventTask, OrganizationEvent } from "@hindsightai/shared";
import { queryKeys } from "@/lib/api/keys";

/** Every task list: the lists by filter, and the tasks of every function. */
const taskLists = (c: string): QueryKey[] => [["company", c, "tasks", "list"], queryKeys.functionTasks(c), queryKeys.teamWorkCounts(c)];

/** One task: its detail with the thread, the runs and the requests under it, and the same task by its key. */
const oneTask = (c: string, task: Pick<EventTask, "id" | "identifier">): QueryKey[] => [queryKeys.task(c, task.id), queryKeys.taskByIdentifier(c, task.identifier)];

/** The function a task works for: its plan, progress, measures and slots sit under it. */
const ofFunction = (c: string, functionId: string | null): QueryKey[] => (functionId ? [queryKeys.businessFunction(c, functionId), queryKeys.dashboardLifecycle(c, functionId)] : []);

/** What a person owes: Waiting on you, its counts in the rail, the inbox and the improvements. */
const owed = (c: string): QueryKey[] => [["company",c,"mailbox"],["company",c,"mail-feedback"],["company",c,"mail-history"],queryKeys.waiting(c), queryKeys.attention(c), queryKeys.inbox(c), queryKeys.sidebarBadges(c), queryKeys.improvements(c)];

/**
 * The queries an event changes. The provider invalidates exactly these, so an open page refreshes them and a
 * closed one marks them stale.
 */
export function queryKeysForEvent(event: OrganizationEvent): QueryKey[] {
  const c = event.companyId;
  switch (event.type) {
    case "work_product.revised":
      return [queryKeys.workProduct(c, event.workProductId), queryKeys.teamWorkCounts(c)];
    case "agent.hired":
      return [queryKeys.teams(c), queryKeys.agents(c)];
    case "run.started":
    case "run.ended": {
      const keys: QueryKey[] = [queryKeys.liveRuns(c), ["company", c, "runs", "list"], queryKeys.run(c, event.run.id), queryKeys.agents(c), queryKeys.activity(c), queryKeys.overview(c)];
      if (event.task) keys.push(...oneTask(c, event.task), ...ofFunction(c, event.task.businessFunctionId));
      if (event.type === "run.ended") {
        if (event.task) keys.push(queryKeys.functionTasks(c));
        if (event.task || event.produced.workProducts > 0 || event.produced.waiting > 0) keys.push(queryKeys.teamWorkCounts(c));
        if (event.produced.waiting > 0) keys.push(...owed(c));
        if (event.produced.documents > 0) keys.push(queryKeys.artifactsRoot(c));
        if (event.produced.workProducts > 0) keys.push(queryKeys.workProductsRoot(c));
      }
      return keys;
    }
    case "task.created":
      return [...taskLists(c), ...ofFunction(c, event.task.businessFunctionId), queryKeys.activity(c), queryKeys.overview(c), queryKeys.inbox(c), queryKeys.sidebarBadges(c)];
    case "task.status_changed":
      return [...oneTask(c, event.task), ...taskLists(c), ...ofFunction(c, event.task.businessFunctionId), ...owed(c), queryKeys.workProductsRoot(c), queryKeys.activity(c), queryKeys.overview(c)];
    case "task.comment_posted":
      return [["company",c,"mail-threads"],["company",c,"mail-messages",event.task.id],...oneTask(c, event.task), queryKeys.activity(c), queryKeys.overview(c), queryKeys.inbox(c), queryKeys.sidebarBadges(c), queryKeys.chats(c)];
    case "task.updated":
      return [...oneTask(c, event.task), ...taskLists(c), queryKeys.activity(c)];
    case "request.waiting":
    case "request.settled":
      return [queryKeys.conversations(c), queryKeys.teamWorkCounts(c), ...oneTask(c, event.task), ...owed(c), ...ofFunction(c, event.task.businessFunctionId), queryKeys.overview(c)];
    case "work_product.stage_changed":
      return [
        queryKeys.workProductsRoot(c),
        queryKeys.teamWorkCounts(c),
        queryKeys.functionTasks(c),
        queryKeys.overview(c),
        ...ofFunction(c, event.workProduct.businessFunctionId),
        ...(event.taskId ? [queryKeys.task(c, event.taskId)] : []),
      ];
  }
}
