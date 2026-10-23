import { Activity, Bot, Coins, FolderKanban, Gavel, Inbox, KeyRound, LayoutDashboard, ListChecks, Network, Plug, Server, Settings, ShieldCheck, Target, Users, Images, MessagesSquare, Gauge, Vote, Repeat, Workflow, GitBranch,
  GraduationCap, BookOpen, type LucideIcon } from "lucide-react";

export type NavId = "inbox" | "approvals" | "decisions" | "overview" | "agents" | "skills" | "connectors" | "org" | "tasks" | "routines" | "cases" | "pipelines" | "learnings" | "projects" | "goals" | "activity" | "costs" | "tools" | "environments" | "secrets" | "people" | "artifacts" | "chats" | "status" | "settings";
export type NavGroup = "work" | "company" | "system";

export interface NavItem {
  /** Also the `nav.<id>` message key. */
  id: NavId;
  icon: LucideIcon;
  group: NavGroup;
  /** URL segment under /c/[slug]/. */
  segment: string;
}

/** Spec §8 sidebar order: Inbox, Overview, then the COMPANY section, then Settings at the bottom. One list for the sidebar and the palette. */
export const NAV_ITEMS: readonly NavItem[] = [
  { id: "inbox", icon: Inbox, group: "work", segment: "inbox" },
  { id: "approvals", icon: Gavel, group: "work", segment: "approvals" },
  // P6b W9: the durable decisions, beside the approvals that are the computed kind.
  { id: "decisions", icon: Vote, group: "work", segment: "decisions" },
  { id: "overview", icon: LayoutDashboard, group: "work", segment: "overview" },
  { id: "agents", icon: Bot, group: "company", segment: "agents" },
  // P6b W12: the company's doctrine, beside the agents that read it.
  { id: "skills", icon: BookOpen, group: "company", segment: "skills" },
  // P6b W7: a conversation with one agent, beside the roster it starts from.
  { id: "chats", icon: MessagesSquare, group: "company", segment: "chats" },
  { id: "connectors", icon: Plug, group: "company", segment: "connectors" },
  { id: "org", icon: Network, group: "company", segment: "org" },
  { id: "tasks", icon: ListChecks, group: "company", segment: "tasks" },
  // P6b W10: in a company that is actually in use this is how most work starts, so it sits beside the tasks
  // it produces rather than below the things that configure the place.
  { id: "routines", icon: Repeat, group: "company", segment: "routines" },
  // P6b W11: a case is one request and a pipeline is the path it takes, so they sit beside the work.
  { id: "cases", icon: Workflow, group: "company", segment: "cases" },
  { id: "pipelines", icon: GitBranch, group: "company", segment: "pipelines" },
  // P7: what the company learned — findings, the supervisor's acts, answered decisions, case moves — by day.
  { id: "learnings", icon: GraduationCap, group: "company", segment: "learnings" },
  { id: "projects", icon: FolderKanban, group: "company", segment: "projects" },
  { id: "goals", icon: Target, group: "company", segment: "goals" },
  // P6b W6: the visible output of the whole system, beside the work that produced it.
  { id: "artifacts", icon: Images, group: "company", segment: "artifacts" },
  // P6b W8: a watched slice of the work, beside the work itself.
  { id: "status", icon: Gauge, group: "company", segment: "status" },
  { id: "activity", icon: Activity, group: "company", segment: "activity" },
  { id: "costs", icon: Coins, group: "company", segment: "costs" },
  { id: "tools", icon: ShieldCheck, group: "system", segment: "tools" },
  // Beside the other two system entries for the same reason: how the company's work is wired, not the work.
  { id: "environments", icon: Server, group: "system", segment: "environments" },
  { id: "secrets", icon: KeyRound, group: "system", segment: "secrets" },
  // P6b W1: who is in the company and what each may do. Beside the other system entries, above Settings.
  { id: "people", icon: Users, group: "system", segment: "settings/access" },
  { id: "settings", icon: Settings, group: "system", segment: "settings" },
];

export const companyHref = (slug: string, segment: string): string => `/c/${slug}/${segment}`;
