import { sql } from "drizzle-orm";
import { tasks, inboxSubjects } from "@hindsight-os/db";

/** Both the original direct chat and a subject conversation have a single recipient. */
export const mailRecipient = sql<
  string | null
>`coalesce(${tasks.conversationUserId},(select s.user_id from ${inboxSubjects} s where s.task_id=${tasks.id}))`;
export const mailVisibleTo = (userId: string | null) => userId === null ? sql<boolean>`${tasks.conversationAgentId} is null` : sql<boolean>`(${tasks.conversationAgentId} is null or ${mailRecipient} is not distinct from ${userId}::uuid)`;
