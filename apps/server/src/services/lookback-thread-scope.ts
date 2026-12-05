import { requestReviewObligations, requestThreads, tasks } from "@hindsight-os/db";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { mailRecipient } from "../repos/mail-recipient";

type Scope = { companyId: string; teamId: string; workProductId: string };

/** The brief and the full reader use the same product, team and recipient boundary. */
export function lookbackThreadScope(scope: Scope) {
  const publicSource = sql`select 1 from ${tasks}
    where ${tasks.companyId} = ${scope.companyId} and ${tasks.id} = ${requestThreads.sourceTaskId}
      and ${tasks.conversationAgentId} is null and ${mailRecipient} is null`;
  const reviewOfProduct = sql`exists (select 1 from ${requestReviewObligations}
    where ${requestReviewObligations.companyId} = ${scope.companyId}
      and ${requestReviewObligations.threadId} = ${requestThreads.id}
      and ${requestReviewObligations.workProductId} = ${scope.workProductId}
      and (${requestReviewObligations.taskId} is null or exists (
        select 1 from ${tasks} where ${tasks.companyId} = ${scope.companyId}
          and ${tasks.id} = ${requestReviewObligations.taskId}
          and ${tasks.conversationAgentId} is null and ${mailRecipient} is null
      )))`;
  return and(
    eq(requestThreads.companyId, scope.companyId),
    or(isNull(requestThreads.teamId), eq(requestThreads.teamId, scope.teamId)),
    isNull(requestThreads.recipientUserId),
    inArray(requestThreads.readCapability, ["company:read", "decisions:answer", "approvals:decide", "tasks:write"]),
    sql`not exists (select 1 from ${requestReviewObligations}
      where ${requestReviewObligations.companyId} = ${scope.companyId}
        and ${requestReviewObligations.threadId} = ${requestThreads.id} and not ${reviewOfProduct})`,
    or(
      sql`exists (${publicSource} and ${tasks.workProductId} = ${scope.workProductId})`,
      and(reviewOfProduct, or(isNull(requestThreads.sourceTaskId), sql`exists (${publicSource} and ${tasks.workProductId} is null)`)),
    ),
  );
}
