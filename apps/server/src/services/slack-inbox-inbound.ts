import {
  agents, requestThreadAttempts, requestThreadMessages, requestThreads, slackInboxDeliveries, slackInboxMirrors,
  slackInboxPreferences, tasks, type Tx,
} from "@hindsightai/db";
import { can, MailReply, RequestThreadReply, type TenancySlot } from "@hindsightai/shared";
import { and, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { ConflictError, DomainError, ForbiddenError, NotFoundError } from "../errors";
import { findCompanyById } from "../repos/companies";
import { mailRecipient } from "../repos/mail-recipient";
import { isRequestFeedbackOpen } from "../repos/request-feedback";
import { requestSourceIsActive, requestThreadVisibleTo } from "../repos/request-threads";
import { findUserById } from "../repos/users";
import type { createMailThreads } from "./mail-threads";
import type { createRequestThreadService } from "./request-threads";
import { slackInboxUrl } from "./slack-inbox-url";

export interface SlackInboxCommands {
  tenancy: Pick<TenancySlot, "role">;
  replyToRequestWithin: ReturnType<typeof createRequestThreadService>["replyToRequestWithin"];
  replyToMailWithin: ReturnType<typeof createMailThreads>["replyWithin"];
}

type Reply = {
  endpointId: string; companyId: string; workspaceId: string; memberId: string; dmId: string; rootTs: string;
  ts: string; parentMayBeBot: boolean; isDm: boolean; userId: string | null; text: string; deliveryId: string; publicUrl: string;
};

type Result = "unmapped" | "refused" | "accepted" | { guidance: string };

/** Only unmapped replies may enter the normal channel-to-task path. Historical mappings remain reserved after opt-out. */
export async function routeSlackInboxReply(
  tx: Tx, commands: SlackInboxCommands, reply: Reply, afterCommit: Array<() => void | Promise<void>>,
): Promise<Result> {
  const pendingRoot = reply.isDm && reply.parentMayBeBot ? and(isNull(slackInboxMirrors.rootTs), sql`exists (
    select 1 from ${slackInboxDeliveries} where ${slackInboxDeliveries.mirrorId} = ${slackInboxMirrors.id}
    and ${slackInboxDeliveries.state} in ('sending','uncertain'))`) : undefined;
  const [mirror] = await tx.select().from(slackInboxMirrors).where(and(
    eq(slackInboxMirrors.companyId, reply.companyId), eq(slackInboxMirrors.endpointId, reply.endpointId),
    eq(slackInboxMirrors.dmId, reply.dmId), or(eq(slackInboxMirrors.rootTs, reply.rootTs), pendingRoot),
  )).orderBy(sql`${slackInboxMirrors.rootTs} is null`).limit(1);
  if (!mirror) return "unmapped";
  // Slack may deliver a reply before we commit the parent timestamp. Roll back the event receipt so Slack can retry.
  if (!mirror.rootTs) throw new DomainError("conflict", 503, "The Slack thread is being synchronized.");
  if (!reply.isDm || !reply.userId || mirror.workspaceId !== reply.workspaceId ||
    mirror.memberId !== reply.memberId || mirror.userId !== reply.userId) return "refused";

  const [preference] = await tx.select({ id: slackInboxPreferences.generation }).from(slackInboxPreferences).where(and(
    eq(slackInboxPreferences.companyId, mirror.companyId), eq(slackInboxPreferences.userId, mirror.userId),
    eq(slackInboxPreferences.generation, mirror.generation), eq(slackInboxPreferences.enabled, true),
    eq(slackInboxPreferences.endpointId, mirror.endpointId), eq(slackInboxPreferences.workspaceId, mirror.workspaceId),
    eq(slackInboxPreferences.memberId, mirror.memberId), eq(slackInboxPreferences.dmId, mirror.dmId),
  )).for("share");
  if (!preference) return "refused";

  const company = await findCompanyById(tx, mirror.companyId);
  const user = await findUserById(tx, mirror.userId);
  const role = company && user && !user.archivedAt && await commands.tenancy.role(user, company);
  if (!company || !role || !can(role, "tasks:write")) return "refused";
  const actor = { companyId: company.id, userId: mirror.userId, role };
  const visible = requestThreadVisibleTo(actor);
  let taskOwner: string | null = null;
  if (mirror.sourceKind === "task") {
    const [owned] = await tx.select({ owner: tasks.conversationAgentId }).from(tasks).where(and(eq(tasks.id, mirror.sourceId),
      eq(tasks.companyId, company.id), isNotNull(tasks.conversationAgentId), sql`${mailRecipient} = ${mirror.userId}`));
    if (!owned?.owner) return "refused";
    taskOwner = owned.owner;
  } else {
    const [thread] = await tx.select({ id: requestThreads.id }).from(requestThreads).where(and(visible, eq(requestThreads.id, mirror.sourceId)));
    if (!thread) return "refused";
  }
  // Private task mail also embeds request threads. Resolve the current decision across the same conversation.
  const scope = and(visible, taskOwner ? and(eq(requestThreads.sourceTaskId, mirror.sourceId),
    eq(requestThreads.ownerAgentId, taskOwner), eq(requestThreads.recipientUserId, mirror.userId),
    sql`${requestThreads.teamId} is not distinct from (select ${agents.teamId} from ${agents} where ${agents.id} = ${taskOwner})`,
  ) : eq(requestThreads.id, mirror.sourceId));
  const open = await tx.select({ attempt: requestThreadAttempts, slackTs: slackInboxDeliveries.slackTs }).from(requestThreads)
    .innerJoin(requestThreadAttempts, and(eq(requestThreadAttempts.threadId, requestThreads.id), eq(requestThreadAttempts.status, "open")))
    .leftJoin(slackInboxDeliveries, and(eq(slackInboxDeliveries.messageId, requestThreadAttempts.messageId), eq(slackInboxDeliveries.mirrorId, mirror.id)))
    .where(scope).limit(2);
  const current = open.length === 1 ? open[0] : undefined;
  let replyThreadId = current?.attempt.threadId ?? (mirror.sourceKind === "thread" ? mirror.sourceId : null);
  const link = slackInboxUrl(reply.publicUrl, company.slug, current?.attempt.threadId ?? mirror.sourceId, current && {
    id: current.attempt.id, revisionId: current.attempt.reviewedDocument?.revisionId ?? current.attempt.review?.revisionId ?? null,
  });
  const guide = (message: string): Result => ({ guidance: `${message} <${link}|Open in Flywheel>.` });
  if (open.length > 1) return guide("There are several requests in this conversation. Choose the one you want to answer in your inbox.");
  if (current && (!current.slackTs || Number(current.slackTs) > Number(reply.ts))) return guide("The request has changed. Check the latest message before replying.");
  if (current && (!await requestSourceIsActive(tx, actor, current.attempt.threadId, current.attempt.id) ||
    (current.attempt.sourceKind === "interaction" && current.attempt.sourceId && current.attempt.actions.some(a => a.optional) &&
      !await isRequestFeedbackOpen(tx, company.id, actor.userId, current.attempt.sourceId)))) return guide("This request is closed.");
  if (current && !(current.attempt.actions.length === 1 && current.attempt.actions[0]?.key === "respond" &&
    current.attempt.actions[0].mode !== "source" && !current.attempt.review && !current.attempt.reviewedDocument)) {
    return guide("This decision needs your review in Flywheel. It is still pending.");
  }
  if (!current) {
    // A delayed Slack reply must never turn a closed decision into a new ordinary comment and wake.
    const [last] = await tx.select({ attemptId: requestThreadAttempts.id, threadId: requestThreadMessages.threadId })
      .from(slackInboxDeliveries)
      .leftJoin(requestThreadMessages, eq(requestThreadMessages.id, slackInboxDeliveries.messageId))
      .leftJoin(requestThreadAttempts, eq(requestThreadAttempts.messageId, slackInboxDeliveries.messageId))
      .where(and(eq(slackInboxDeliveries.mirrorId, mirror.id), sql`${slackInboxDeliveries.slackTs}::numeric <= ${reply.ts}::numeric`))
      .orderBy(desc(slackInboxDeliveries.sequence)).limit(1);
    if (last?.attemptId) return guide("This request is closed.");
    if (!last) return guide("Check the latest message before replying.");
    replyThreadId ??= last.threadId;
  }
  const common = { deliveryKey: reply.deliveryId, body: reply.text };
  try {
    // A rejected canonical command can have intermediate writes. Roll them back while retaining the webhook receipt.
    await tx.transaction(async (commandTx) => {
      if (replyThreadId) {
        const input = RequestThreadReply.safeParse({ ...common, expectedAttemptId: current?.attempt.id ?? null });
        if (!input.success) throw new ConflictError("Unusable reply");
        await commands.replyToRequestWithin(commandTx, afterCommit, replyThreadId, input.data, actor);
      } else {
        const input = MailReply.safeParse(common);
        if (!input.success) throw new ConflictError("Unusable reply");
        await commands.replyToMailWithin(commandTx, company.id, actor.userId, mirror.sourceId, input.data, afterCommit);
      }
    });
    return "accepted";
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) return "refused";
    if (error instanceof ConflictError) return guide("Your reply could not be applied. Check the current conversation.");
    throw error;
  }
}
