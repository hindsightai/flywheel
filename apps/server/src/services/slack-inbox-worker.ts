import {
  agents, chatEndpoints, chatExternalPrincipals, chatIdentityLinks, requestThreadAttempts, requestThreadMessages, requestThreads,
  slackInboxDeliveries as deliveries, slackInboxMirrors as mirrors, slackInboxPreferences as preferences, taskComments, tasks, teams,
  type Database, type Executor, type Tx,
} from "@hindsight-os/db";
import { can, MemberRole, type TenancySlot } from "@hindsight-os/shared";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { isRequestFeedbackOpen } from "../repos/request-feedback";
import { mailRecipient } from "../repos/mail-recipient";
import { findMembership } from "../repos/public-mcp";
import { requestThreadVisibleTo, requestSourceIsActive, type RequestThreadActor } from "../repos/request-threads";
import { findUserById } from "../repos/users";
import type { ChatChannelsService } from "./chat-channels";
import type { Logger } from "../log";
import { SlackApiError } from "./slack";
import { slackInboxUrl } from "./slack-inbox-url";

type Mirror = typeof mirrors.$inferSelect;
type Destination = typeof preferences.$inferSelect;
type Delivery = typeof deliveries.$inferSelect;
type Channels = Pick<ChatChannelsService, "postSlackInboxMessage" | "updateSlackInboxMessage" | "findSlackInboxMessage">;
const safe = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const leaseMs = 120_000;

async function member(db: Executor, tenancy: TenancySlot, { userId, companyId }: Destination | Mirror) {
  const user = await findUserById(db, userId);
  const membership = user && !user.archivedAt ? await findMembership(db, tenancy, companyId, user) : null;
  const role = MemberRole.safeParse(membership?.role);
  return membership && role.success && can(role.data, "company:read") ? { ...membership, role: role.data } : null;
}

async function validLink(tx: Tx, mirror: Mirror) {
  const [link] = await tx.select({ id: chatIdentityLinks.id }).from(chatIdentityLinks)
    .innerJoin(chatExternalPrincipals, eq(chatIdentityLinks.principalId, chatExternalPrincipals.id))
    .innerJoin(chatEndpoints, eq(chatEndpoints.id, chatIdentityLinks.endpointId))
    .where(and(eq(chatIdentityLinks.companyId, mirror.companyId), eq(chatIdentityLinks.userId, mirror.userId),
      eq(chatIdentityLinks.status, "linked"), eq(chatEndpoints.id, mirror.endpointId), eq(chatEndpoints.companyId, mirror.companyId),
      eq(chatEndpoints.allowDirectMessages, true), eq(chatEndpoints.provider, "slack"), eq(chatEndpoints.providerAccountId, mirror.workspaceId), eq(chatEndpoints.status, "active"),
      eq(chatExternalPrincipals.companyId, mirror.companyId), eq(chatExternalPrincipals.provider, "slack"),
      eq(chatExternalPrincipals.providerAccountId, mirror.workspaceId), eq(chatExternalPrincipals.externalId, mirror.memberId),
      eq(chatExternalPrincipals.kind, "user"), eq(chatExternalPrincipals.isBot, false))).limit(1);
  return !!link;
}

async function alert(tx: Tx, actor: RequestThreadActor, mirror: Mirror, messageId: string, publicUrl: string, slug: string) {
  const [turn] = await tx.select({ message: requestThreadMessages, thread: requestThreads, attempt: requestThreadAttempts })
    .from(requestThreadMessages).innerJoin(requestThreads, eq(requestThreads.id, requestThreadMessages.threadId))
    .leftJoin(requestThreadAttempts, eq(requestThreadAttempts.messageId, requestThreadMessages.id))
    .where(and(eq(requestThreadMessages.id, messageId), requestThreadVisibleTo(actor),
      mirror.sourceKind === "thread" ? eq(requestThreads.id, mirror.sourceId) : eq(requestThreads.sourceTaskId, mirror.sourceId)));
  if (turn) {
    const { message, thread, attempt } = turn;
    const revision = attempt?.review ?? attempt?.reviewedDocument;
    let status: string | null = attempt?.status ?? null;
    if (attempt?.status === "open") {
      const active = await requestSourceIsActive(tx, actor, thread.id, attempt.id);
      const optional = attempt.sourceKind === "interaction" && attempt.sourceId && attempt.actions.some(a => a.optional);
      if (!active || (optional && !await isRequestFeedbackOpen(tx, actor.companyId, actor.userId, attempt.sourceId!))) status = "closed";
    }
    const url = slackInboxUrl(publicUrl, slug, thread.id, attempt ? { id: attempt.id, revisionId: revision?.revisionId ?? null } : undefined);
    const author = [message.sender.team, message.sender.role].filter(Boolean).join(" · ");
    const action = attempt?.actions.filter(item => can(actor.role, item.capability)).map(item => item.label).join(" / ");
    const caption = [status && status !== "open" ? `Decision ${status}` : action, revision ? `Revision ${revision.revisionNumber}` : null].filter(Boolean).join(" · ");
    return { text: [safe(author), safe(thread.subject), safe(message.body.slice(0, 10_000)), safe(caption), `<${url}|${revision ? "Open review" : "Open inbox message"}>`].filter(Boolean).join("\n\n"), status };
  }
  if (mirror.sourceKind !== "task") return null;
  const [mail] = await tx.select({ subject: tasks.title, message: taskComments, team: teams.name, sender: agents.title }).from(taskComments)
    .innerJoin(tasks, eq(tasks.id, taskComments.taskId)).leftJoin(agents, eq(agents.id, taskComments.authorId)).leftJoin(teams, eq(teams.id, agents.teamId))
    .where(and(eq(taskComments.id, messageId), eq(tasks.companyId, actor.companyId), eq(tasks.id, mirror.sourceId),
      isNotNull(tasks.conversationAgentId), sql`${mailRecipient} = ${actor.userId}::uuid`,
      sql`${taskComments.mailKind} is distinct from 'internal' and coalesce(${taskComments.sourceTrust}->>'state','') <> 'quarantined'`));
  if (!mail) return null;
  const author = [mail.team, mail.sender ?? "Hindsight OS"].filter(Boolean).join(" · ");
  return { status: null, text: [safe(author), safe(mail.subject), safe(mail.message.body.slice(0, 10_000)),
    `<${slackInboxUrl(publicUrl, slug, mirror.sourceId)}|Open inbox message>`].join("\n\n") };
}

export function createSlackInboxWorker({ db, publicUrl, channels, tenancy, reconcile, log }: {
  db: Database; publicUrl: string; channels: Channels; tenancy: TenancySlot; log?: Pick<Logger, "warn">;
  reconcile?: (actor: RequestThreadActor, since: Date) => Promise<unknown>;
}) {
  async function claim() {
    return db.transaction(async tx => {
      const [delivery] = await tx.select().from(deliveries)
        .where(and(sql`((${deliveries.nextAt} <= now() and ${deliveries.state} in ('pending','sending','uncertain','updating')) or
            (${deliveries.state} = 'sent' and ${deliveries.status} = 'open' and (${deliveries.nextAt} <= now() or exists (
              select 1 from ${requestThreadAttempts} where ${requestThreadAttempts.messageId} = ${deliveries.messageId}
                and ${requestThreadAttempts.status} <> 'open'))))`,
          sql`not exists (select 1 from ${deliveries} earlier where earlier.mirror_id = ${deliveries.mirrorId}
                and earlier.sequence < ${deliveries.sequence} and earlier.state in ('pending','sending','uncertain'))`))
        .orderBy(asc(deliveries.nextAt), asc(deliveries.sequence)).limit(1).for("update", { skipLocked: true });
      if (!delivery) return null;
      const [mirror] = await tx.select().from(mirrors).where(eq(mirrors.id, delivery.mirrorId));
      const [leased] = await tx.update(deliveries).set({ state: delivery.slackTs ? "updating" : "sending",
        attempts: sql`${deliveries.attempts} + 1`, nextAt: new Date(Date.now() + leaseMs) }).where(eq(deliveries.id, delivery.id)).returning();
      return { delivery, mirror: mirror!, attempt: leased!.attempts };
    });
  }

  async function deliver(job: { delivery: Delivery; mirror: Mirror; attempt: number }) {
    const { delivery, mirror } = job;
    const target = and(eq(deliveries.id, delivery.id), eq(deliveries.attempts, job.attempt));
    let providerAttempted = false;
    try {
      await db.transaction(async tx => {
        // Fence a stalled claimant and serialize an author replacing an in-flight system notice.
        const [owned] = await tx.select().from(deliveries).where(target).for("update");
        if (!owned) return;
        // Disable and generation switches serialize with the last check and send.
        const [preference] = await tx.select().from(preferences).where(and(eq(preferences.companyId, mirror.companyId),
          eq(preferences.userId, mirror.userId), eq(preferences.generation, mirror.generation), eq(preferences.enabled, true))).for("share");
        const membership = preference && await member(tx, tenancy, preference);
        const skip = () => tx.update(deliveries).set({ state: "skipped" }).where(target);
        if (!preference || !membership) { await skip(); return; }
        if (!await validLink(tx, mirror)) throw new SlackApiError("destination_unavailable");
        const current = await alert(tx, { companyId: mirror.companyId, userId: mirror.userId, role: membership.role }, mirror,
          owned.messageId, publicUrl, membership.companySlug);
        if (!current) { await skip(); return; }
        const nextCheck = current.status === "open" ? new Date(Date.now() + 300_000) : new Date();
        if (delivery.state === "sent" && delivery.status === current.status && delivery.messageId === owned.messageId) {
          await tx.update(deliveries).set({ state: "sent", nextAt: nextCheck }).where(target);
          return;
        }
        const route = { channel: mirror.dmId, ...(mirror.rootTs ? { threadTs: mirror.rootTs } : {}) };
        let ts = delivery.slackTs;
        if (!ts && (delivery.state === "sending" || delivery.state === "uncertain")) {
          // After a crash or timeout, only a positive match proves the first send's outcome.
          const found = await channels.findSlackInboxMessage(mirror.companyId, mirror.endpointId,
            { ...route, clientMessageId: delivery.id, oldest: String(Math.floor(delivery.createdAt.getTime() / 1000) - 5) }, tx);
          if (!found || found.channel !== mirror.dmId) throw new Error("Slack message awaiting reconciliation");
          ts = found.ts;
        }
        if (!ts && current.status && current.status !== "open") { await skip(); return; }
        providerAttempted = true;
        if (ts) {
          await channels.updateSlackInboxMessage(mirror.companyId, mirror.endpointId, { channel: mirror.dmId, ts, text: current.text }, tx);
        } else {
          const posted = await channels.postSlackInboxMessage(mirror.companyId, mirror.endpointId,
            { ...route, text: current.text, clientMessageId: delivery.id }, tx);
          if (posted.channel !== mirror.dmId) throw new Error("Unexpected Slack destination");
          ts = posted.ts;
        }
        if (!mirror.rootTs) await tx.update(mirrors).set({ rootTs: ts }).where(eq(mirrors.id, mirror.id));
        await tx.update(deliveries).set({ state: "sent", status: current.status, slackTs: ts, nextAt: nextCheck }).where(target);
      });
    } catch (error) {
      const knownRefusal = error instanceof SlackApiError && error.slackCode !== "no_message_id";
      const uncertain = delivery.state === "sending" || delivery.state === "uncertain" || (providerAttempted && !knownRefusal);
      const delay = (error instanceof SlackApiError && error.retryAfterMs) || Math.min(3600_000, 5000 * 2 ** Math.min(job.attempt, 10));
      await db.update(deliveries).set({ state: delivery.slackTs ? "updating" : uncertain ? "uncertain" : "pending",
        nextAt: new Date(Date.now() + delay) }).where(target);
      log?.warn("Slack inbox delivery deferred", { deliveryId: delivery.id, sourceId: mirror.sourceId, attempts: job.attempt,
        retryInMs: delay, uncertain, ageMs: Date.now() - delivery.createdAt.getTime(),
        ...(error instanceof SlackApiError && { providerCode: error.slackCode }) });
      if (knownRefusal && ["invalid_auth", "token_revoked", "account_inactive", "missing_scope", "destination_unavailable", "channel_not_found"].includes(error.slackCode)) {
        await db.update(preferences).set({ lastError: error.slackCode }).where(eq(preferences.generation, mirror.generation));
      }
    }
  }
  let stopped = false;
  let running: Promise<void> | undefined;
  async function tick() {
    if (reconcile && !stopped) {
      const active = await db.select().from(preferences).where(eq(preferences.enabled, true));
      for (const pref of active) {
        if (stopped) break;
        try {
          const membership = await member(db, tenancy, pref);
          if (membership) await reconcile({ userId: pref.userId, companyId: pref.companyId, role: membership.role }, pref.enabledAt);
        } catch {
          log?.warn("Slack inbox notice reconciliation deferred", { companyId: pref.companyId, userId: pref.userId });
        }
      }
    }
    for (let i = 0; !stopped && i < 50; i++) {
      const job = await claim();
      if (!job) break;
      await deliver(job);
    }
  }
  return {
    tick,
    startDelivery() {
      if (running || stopped) return;
      running = tick().catch(() => { log?.warn("Slack inbox worker failed"); }).finally(() => { running = undefined; });
    },
    async stopDelivery() {
      stopped = true;
      await running;
    },
  };
}
