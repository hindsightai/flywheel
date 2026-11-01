import { and, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import {
  announcementDismissals,
  announcements,
  joinRequests,
  resourceMemberships,
  routineTriggers,
  routines,
  runs,
  taskInteractions,
  tasks,
  userInboxAgentPolicies,
  type Database,
} from "@hindsight-os/db";
import {
  NEEDS_YOU_CODES,
  type Announcement,
  type Attention,
  type AttentionItem,
  type InboxAgentPolicy,
  type ResourceKind,
  type ResourceMemberships,
  type SidebarBadges,
  type UpdateInboxAgentPolicy,
} from "@hindsight-os/shared";
import { findCompanyById } from "../repos/companies";
import { archiveInboxTask, unarchiveInboxTask } from "../repos/inbox";
import { NotFoundError } from "../errors";
import type { InboxService } from "./inbox";

export interface AttentionServiceDeps {
  db: Database;
  inbox: Pick<InboxService, "listForCompany">;
  /** Saved logins a person has to renew: "YouTube needs you to sign in again" belongs in the same feed. */
  browsers?: { needingSignIn(companyId: string): Promise<Array<{ id: string; connectionId: string; name: string; since: string }>> } | undefined;
  now?: () => Date;
}

export function createAttentionService(deps: AttentionServiceDeps) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  async function requireCompany(companyId: string): Promise<void> {
    if (!(await findCompanyById(db, companyId))) throw new NotFoundError("Company not found", { companyId });
  }

  /** Runs that ended badly and nothing has been done about: the only run state that wants a person. */
  async function failedRuns(companyId: string): Promise<{ id: string; finishedAt: Date | null; agentId: string }[]> {
    return db
      .select({ id: runs.id, finishedAt: runs.finishedAt, agentId: runs.agentId })
      .from(runs)
      .where(and(eq(runs.companyId, companyId), inArray(runs.status, ["failed"])));
  }

  /**
   * Enabled schedule triggers of enabled routines due more than 15 minutes ago. The sweep runs each tick, so a
   * trigger still due then is one the clock could not fire. It clears when the sweep fires it, whatever the outcome.
   */
  async function missedRoutines(companyId: string): Promise<AttentionItem[]> {
    const before = new Date(now().getTime() - MISSED_AFTER_MS);
    const rows = await db
      .select({ triggerId: routineTriggers.id, routineId: routines.id, name: routines.name, schedule: routineTriggers.schedule, nextDueAt: routineTriggers.nextDueAt })
      .from(routineTriggers)
      .innerJoin(routines, eq(routines.id, routineTriggers.routineId))
      .where(and(eq(routines.companyId, companyId), eq(routines.enabled, true), eq(routineTriggers.enabled, true), eq(routineTriggers.kind, "schedule"), lte(routineTriggers.nextDueAt, before)));
    return rows.map((row) => {
      const dueAt = row.nextDueAt as Date;
      const schedule = row.schedule as { kind?: string; timeZone?: string } | null;
      const timeZone = schedule?.kind === "cron" && schedule.timeZone ? schedule.timeZone : "UTC";
      return { kind: "routine_missed", id: row.triggerId, title: `${row.name} did not fire at ${formatDue(dueAt, timeZone)}.`, detail: "", since: dueAt.toISOString(), href: `routines/${row.routineId}` };
    });
  }

  return {
    /**
     * The counts beside the sidebar's entries, in one request.
     *
     * One query set rather than one per badge: the sidebar renders on every page, and five parallel counts
     * per navigation is how a product gets slow in a way nobody can point at.
     *
     * `inbox` is not the sum of the others. It is what the inbox page would show, which is the number a
     * person reconciles against when they open it — a badge that disagrees with the page under it is worse
     * than no badge.
     */
    async badges(companyId: string, userId: string): Promise<SidebarBadges> {
      await requireCompany(companyId);
      const inbox = await deps.inbox.listForCompany(companyId, { id: userId });
      // Task 3.18: a request to approve is an `approve` request on a task.
      const pendingApprovals = await db
        .select({ id: taskInteractions.id })
        .from(taskInteractions)
        .where(and(eq(taskInteractions.companyId, companyId), eq(taskInteractions.kind, "approve"), eq(taskInteractions.status, "pending")));
      const pendingJoins = await db
        .select({ id: joinRequests.id })
        .from(joinRequests)
        .where(and(eq(joinRequests.companyId, companyId), eq(joinRequests.status, "pending")));
      const blocked = inbox.items.filter((item) => item.task.blockedReason && NEEDS_YOU_CODES.includes(item.task.blockedReason.code)).length;
      return {
        inbox: inbox.unreadCount + inbox.decisions.length,
        approvals: pendingApprovals.length,
        decisions: inbox.decisions.length,
        blocked,
        failedRuns: (await failedRuns(companyId)).length,
        joinRequests: pendingJoins.length,
      };
    },

    /**
     * One feed of everything wanting this person, across kinds.
     *
     * Small rows on purpose: it is a list you scan to decide where to go, and a row carrying a whole task
     * would make the payload the size of the board. Ordered by how long each has been waiting, because the
     * one that has been sitting for three days is the one to look at.
     */
    async attention(companyId: string, userId: string): Promise<Attention> {
      await requireCompany(companyId);
      const inbox = await deps.inbox.listForCompany(companyId, { id: userId });
      const items: AttentionItem[] = [];
      for (const decision of inbox.decisions) {
        items.push({ kind: "decision", id: decisionId(decision), title: decision.sentence, detail: "", since: decision.since, href: "inbox" });
      }
      for (const item of inbox.items) {
        if (!item.task.blockedReason) continue;
        items.push({
          kind: "blocked",
          id: item.task.id,
          title: item.task.title,
          detail: item.task.blockedReason.code,
          since: item.task.blockedReason.since,
          href: `tasks/${item.task.identifier}`,
        });
      }
      for (const run of await failedRuns(companyId)) {
        items.push({ kind: "failed_run", id: run.id, title: run.id, detail: "failed", since: (run.finishedAt ?? now()).toISOString(), href: `activity` });
      }
      const joins = await db
        .select({ id: joinRequests.id, note: joinRequests.note, createdAt: joinRequests.createdAt })
        .from(joinRequests)
        .where(and(eq(joinRequests.companyId, companyId), eq(joinRequests.status, "pending")));
      for (const join of joins) items.push({ kind: "join_request", id: join.id, title: join.note || join.id, detail: "", since: join.createdAt.toISOString(), href: "settings/access" });
      for (const login of (await deps.browsers?.needingSignIn(companyId)) ?? []) items.push({ kind: "sign_in_needed", id: login.id, title: login.name, detail: "", since: login.since, href: `connectors/${login.connectionId}` });
      items.push(...(await missedRoutines(companyId)));
      items.sort((a, b) => a.since.localeCompare(b.since));
      return { items };
    },

    async archive(companyId: string, taskId: string, userId: string): Promise<void> {
      const [task] = await db.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.companyId, companyId), eq(tasks.id, taskId))).limit(1);
      if (!task) throw new NotFoundError("Task not found", { companyId, taskId });
      await archiveInboxTask(db, { companyId, taskId, userId });
    },

    async unarchive(companyId: string, taskId: string, userId: string): Promise<void> {
      await unarchiveInboxTask(db, taskId, userId);
    },

    async policy(companyId: string, userId: string): Promise<InboxAgentPolicy> {
      await requireCompany(companyId);
      const [row] = await db
        .select()
        .from(userInboxAgentPolicies)
        .where(and(eq(userInboxAgentPolicies.companyId, companyId), eq(userInboxAgentPolicies.userId, userId)))
        .limit(1);
      // No row is the default, and the default is open: a product that starts muted drops work silently.
      return row ? { mode: row.mode, allowedAgentIds: row.allowedAgentIds } : { mode: "open", allowedAgentIds: [] };
    },

    async setPolicy(companyId: string, userId: string, input: UpdateInboxAgentPolicy): Promise<InboxAgentPolicy> {
      await requireCompany(companyId);
      const allowedAgentIds = input.mode === "allowlist" ? [...new Set(input.allowedAgentIds)] : [];
      await db
        .insert(userInboxAgentPolicies)
        .values({ companyId, userId, mode: input.mode, allowedAgentIds })
        .onConflictDoUpdate({ target: [userInboxAgentPolicies.companyId, userInboxAgentPolicies.userId], set: { mode: input.mode, allowedAgentIds, updatedAt: now() } });
      return { mode: input.mode, allowedAgentIds };
    },

    /** Published, not expired, not dismissed by this person. Newest first; usually zero or one. */
    async currentAnnouncements(userId: string): Promise<Announcement[]> {
      const rows = await db
        .select({ announcement: announcements })
        .from(announcements)
        .leftJoin(announcementDismissals, and(eq(announcementDismissals.announcementId, announcements.id), eq(announcementDismissals.userId, userId)))
        .where(
          and(
            isNotNull(announcements.publishedAt),
            lte(announcements.publishedAt, sql`now()`),
            or(isNull(announcements.expiresAt), sql`${announcements.expiresAt} > now()`),
            isNull(announcementDismissals.dismissedAt),
          ),
        );
      return rows
        .map(({ announcement }) => ({
          id: announcement.id,
          title: announcement.title,
          body: announcement.body,
          tone: announcement.tone as "info" | "warning",
          linkUrl: announcement.linkUrl,
          publishedAt: announcement.publishedAt?.toISOString() ?? null,
          expiresAt: announcement.expiresAt?.toISOString() ?? null,
        }))
        .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
    },

    async dismissAnnouncement(announcementId: string, userId: string): Promise<void> {
      const [row] = await db.select({ id: announcements.id }).from(announcements).where(eq(announcements.id, announcementId)).limit(1);
      if (!row) throw new NotFoundError("Announcement not found");
      await db.insert(announcementDismissals).values({ announcementId, userId }).onConflictDoNothing();
    },

    async memberships(companyId: string, userId: string): Promise<ResourceMemberships> {
      await requireCompany(companyId);
      const rows = await db
        .select({ resourceKind: resourceMemberships.resourceKind, resourceId: resourceMemberships.resourceId })
        .from(resourceMemberships)
        .where(and(eq(resourceMemberships.companyId, companyId), eq(resourceMemberships.userId, userId)));
      return {
        projects: rows.filter((row) => row.resourceKind === "project").map((row) => row.resourceId),
        agents: rows.filter((row) => row.resourceKind === "agent").map((row) => row.resourceId),
      };
    },

    async follow(companyId: string, userId: string, resourceKind: ResourceKind, resourceId: string, following: boolean): Promise<ResourceMemberships> {
      await requireCompany(companyId);
      if (following) {
        await db.insert(resourceMemberships).values({ companyId, userId, resourceKind, resourceId }).onConflictDoNothing();
      } else {
        await db
          .delete(resourceMemberships)
          .where(
            and(
              eq(resourceMemberships.companyId, companyId),
              eq(resourceMemberships.userId, userId),
              eq(resourceMemberships.resourceKind, resourceKind),
              eq(resourceMemberships.resourceId, resourceId),
            ),
          );
      }
      return this.memberships(companyId, userId);
    },
  };
}

/** A trigger due longer ago than this is one the clock could not fire. */
const MISSED_AFTER_MS = 15 * 60_000;

/** "Jan 15, 08:15 CT": the due time in the zone the schedule keeps. */
function formatDue(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone, timeZoneName: "shortGeneric" }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("month")} ${part("day")}, ${part("hour")}:${part("minute")} ${part("timeZoneName")}`;
}

/** A decision has no id of its own: it is whichever row behind it is waiting. */
function decisionId(decision: { kind: string } & Record<string, unknown>): string {
  for (const key of ["interaction", "incident", "promotion", "proposal", "request"]) {
    const value = decision[key];
    if (value && typeof value === "object" && "id" in value && typeof (value as { id: unknown }).id === "string") return (value as { id: string }).id;
  }
  return decision.kind;
}

export type AttentionService = ReturnType<typeof createAttentionService>;
