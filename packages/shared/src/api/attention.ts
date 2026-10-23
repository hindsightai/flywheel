import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * The five ways to look at the inbox.
 *
 * Views rather than filters on a list, because they are five different questions and each has its own
 * ordering: `mine` is what is assigned to me, `recent` is what moved, `unread` is what I have not looked at,
 * `blocked` is what is stuck and is sorted longest-stopped-first (P6a), `all` is everything the inbox would
 * ever show. Archived tasks are in none of them; `all` means all of the live ones.
 */
export const INBOX_VIEWS = ["mine", "recent", "unread", "blocked", "all"] as const;
export const InboxView = z.enum(INBOX_VIEWS);
export type InboxView = z.infer<typeof InboxView>;

export const INBOX_AGENT_MODES = ["open", "allowlist", "muted"] as const;
export const InboxAgentMode = z.enum(INBOX_AGENT_MODES);
export type InboxAgentMode = z.infer<typeof InboxAgentMode>;

/**
 * Which agents may put something in this person's inbox.
 *
 * `muted` is not "turn the inbox off": work assigned to them still arrives. It governs what an *agent* can
 * push at them unasked, which is the thing that becomes unbearable first in a company with twenty agents.
 */
export const InboxAgentPolicy = z
  .object({ mode: InboxAgentMode, allowedAgentIds: z.array(Id) })
  .meta({ id: "InboxAgentPolicy" });
export type InboxAgentPolicy = z.infer<typeof InboxAgentPolicy>;

export const UpdateInboxAgentPolicy = z
  .object({ mode: InboxAgentMode, allowedAgentIds: z.array(Id).max(200).default([]) })
  .meta({ id: "UpdateInboxAgentPolicy" });
export type UpdateInboxAgentPolicy = z.infer<typeof UpdateInboxAgentPolicy>;

/**
 * The counts beside the sidebar's entries.
 *
 * One request for all of them rather than one per page, because the sidebar is on every page and five
 * parallel count queries on every navigation is how a product gets slow in a way nobody can point at.
 */
export const SidebarBadges = z
  .object({
    inbox: z.number().int().nonnegative(),
    approvals: z.number().int().nonnegative(),
    decisions: z.number().int().nonnegative(),
    blocked: z.number().int().nonnegative(),
    failedRuns: z.number().int().nonnegative(),
    joinRequests: z.number().int().nonnegative(),
  })
  .meta({ id: "SidebarBadges" });
export type SidebarBadges = z.infer<typeof SidebarBadges>;

export const ATTENTION_KINDS = ["decision", "blocked", "failed_run", "join_request", "unread", "sign_in_needed"] as const;
export const AttentionKind = z.enum(ATTENTION_KINDS);
export type AttentionKind = z.infer<typeof AttentionKind>;

/**
 * One feed of everything wanting a person, across kinds, newest-stopped first.
 *
 * Deliberately a flat list of small rows rather than the full objects: it is a feed you scan to decide where
 * to go, and a row that carried a whole task would make the payload the size of the board.
 */
export const AttentionItem = z
  .object({
    kind: AttentionKind,
    id: Id,
    title: z.string(),
    detail: z.string(),
    since: z.iso.datetime(),
    /** Where clicking goes, as a path under the company: `tasks/HOS-12`, `approvals/<id>`. */
    href: z.string(),
  })
  .meta({ id: "AttentionItem" });
export type AttentionItem = z.infer<typeof AttentionItem>;

export const Attention = z.object({ items: z.array(AttentionItem) }).meta({ id: "Attention" });
export type Attention = z.infer<typeof Attention>;

export const Announcement = z
  .object({
    id: Id,
    title: z.string(),
    body: z.string(),
    tone: z.enum(["info", "warning"]),
    linkUrl: z.string().nullable(),
    publishedAt: z.iso.datetime().nullable(),
    expiresAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "Announcement" });
export type Announcement = z.infer<typeof Announcement>;

export const AnnouncementList = z.object({ items: z.array(Announcement) }).meta({ id: "AnnouncementList" });
export type AnnouncementList = z.infer<typeof AnnouncementList>;

export const RESOURCE_KINDS = ["project", "agent", "goal"] as const;
export const ResourceKind = z.enum(RESOURCE_KINDS);
export type ResourceKind = z.infer<typeof ResourceKind>;

/** What this person is following. Opt-in: an absent row is the default, which is "only what I am assigned". */
export const ResourceMemberships = z
  .object({ projects: z.array(Id), agents: z.array(Id), goals: z.array(Id) })
  .meta({ id: "ResourceMemberships" });
export type ResourceMemberships = z.infer<typeof ResourceMemberships>;

export const SetResourceMembership = z.object({ following: z.boolean() }).meta({ id: "SetResourceMembership" });
export type SetResourceMembership = z.infer<typeof SetResourceMembership>;
