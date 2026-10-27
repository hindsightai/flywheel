import {
  Activity,
  Bot,
  Coins,
  FolderKanban,
  Gavel,
  Inbox,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  Network,
  Plug,
  Server,
  Settings,
  ShieldCheck,
  Target,
  Users,
  Images,
  MessagesSquare,
  Gauge,
  Vote,
  Repeat,
  Workflow,
  GitBranch,
  GraduationCap,
  BookOpen,
  Download,
  Upload,
  Puzzle,
  Eye,
  Globe,
  Building2,
  MessageCircle,
  type LucideIcon,
} from "lucide-react";

export type NavId =
  | "chief"
  | "overview"
  | "inbox"
  | "tasks"
  | "projects"
  | "routines"
  | "artifacts"
  | "agents"
  | "skills"
  | "connectors"
  | "browser"
  | "audit"
  | "approvals"
  | "decisions"
  | "org"
  | "cases"
  | "pipelines"
  | "learnings"
  | "goals"
  | "chats"
  | "status"
  | "activity"
  | "costs"
  | "settings"
  | "people"
  | "secrets"
  | "environments"
  | "tools"
  | "export"
  | "import"
  | "plugins"
  | "supervisor"
  | "instanceSettings"
  | "instancePlugins";

/** `top` and the two labelled groups are the sidebar; `folded` is reachable from the palette and from inside other pages; `settings` is the settings area's own nav. */
export type NavGroup = "top" | "work" | "company" | "folded" | "settings";

export type SettingsGroup = "company" | "data" | "extend" | "instance";

export interface NavItem {
  /** Also the `nav.<id>` message key. */
  id: NavId;
  icon: LucideIcon;
  group: NavGroup;
  /** URL segment under /c/[slug]/, "" for the company root, or an absolute path when it starts with "/". */
  segment: string;
  /** Settings items only: which block of the settings nav they sit in. */
  settingsGroup?: SettingsGroup;
}

/**
 * P9 W1, as P10c leaves it: twelve things in the sidebar, in three groups. The first group has no label and holds
 * the three destinations an operator returns to all day; the second is the work; the third is the company that does
 * it. Everything that used to be a top-level entry still has its page — it is reached from the palette, from a tab
 * inside one of these twelve, or from the settings area — so nothing became unreachable, it just stopped shouting.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  // P10a: the company opens on the Chief; the dashboard is one click away.
  { id: "chief", icon: MessageCircle, group: "top", segment: "" },
  { id: "overview", icon: LayoutDashboard, group: "top", segment: "overview" },
  { id: "inbox", icon: Inbox, group: "top", segment: "inbox" },
  /**
   * P11d D4: the deliverables lead the work, because the thing the company hands over is what the Boss came to see.
   * The gallery sat fifth of five and the word "deliverable" reached one sub-row in the whole web app. This reverses
   * P10c R34, which gave the first place to the objectives.
   *
   * The segment stays `artifacts`. The record is an artifact in the data, in the API and in this file's `NavId`;
   * only the label is the Boss's word. The same rule already holds for `goals`.
   */
  { id: "artifacts", icon: Images, group: "work", segment: "artifacts" },
  /**
   * P10c R35: the objectives come second, and the work below them is for them. The segment stays `goals` for the
   * reason above: the record is a goal everywhere in the data and in the API, and renaming a route the Boss has
   * already bookmarked buys nothing.
   */
  { id: "goals", icon: Target, group: "work", segment: "goals" },
  { id: "tasks", icon: ListChecks, group: "work", segment: "tasks" },
  { id: "projects", icon: FolderKanban, group: "work", segment: "projects" },
  { id: "routines", icon: Repeat, group: "work", segment: "routines" },
  { id: "agents", icon: Bot, group: "company", segment: "agents" },
  { id: "skills", icon: BookOpen, group: "company", segment: "skills" },
  { id: "connectors", icon: Plug, group: "company", segment: "connectors" },
  /**
   * The browser is how an agent reaches an account that has no API, which is most of them. It is a sidebar entry
   * and not a row inside Connectors, because a person comes back to a browser that is already open and has no way
   * to guess which task it is on.
   */
  { id: "browser", icon: Globe, group: "company", segment: "browser" },
  { id: "audit", icon: Activity, group: "company", segment: "audit" },
];

/** Pages with a route and a palette entry but no sidebar slot. Each names where it is reached from in the sidebar. */
export const FOLDED_ITEMS: readonly NavItem[] = [
  { id: "approvals", icon: Gavel, group: "folded", segment: "approvals" },
  { id: "decisions", icon: Vote, group: "folded", segment: "decisions" },
  { id: "org", icon: Network, group: "folded", segment: "org" },
  { id: "cases", icon: Workflow, group: "folded", segment: "cases" },
  { id: "pipelines", icon: GitBranch, group: "folded", segment: "pipelines" },
  { id: "learnings", icon: GraduationCap, group: "folded", segment: "audit?tab=learnings" },
  { id: "chats", icon: MessagesSquare, group: "folded", segment: "chats" },
  { id: "status", icon: Gauge, group: "folded", segment: "audit?tab=watch" },
  { id: "costs", icon: Coins, group: "folded", segment: "audit?tab=costs" },
];

/** The settings area's left nav. Three former sidebar entries (tools, environments, secrets) live here now. */
export const SETTINGS_ITEMS: readonly NavItem[] = [
  { id: "settings", icon: Settings, group: "settings", segment: "settings", settingsGroup: "company" },
  { id: "people", icon: Users, group: "settings", segment: "settings/access", settingsGroup: "company" },
  { id: "secrets", icon: KeyRound, group: "settings", segment: "settings/secrets", settingsGroup: "company" },
  { id: "environments", icon: Server, group: "settings", segment: "settings/environments", settingsGroup: "company" },
  { id: "tools", icon: ShieldCheck, group: "settings", segment: "settings/tools", settingsGroup: "company" },
  { id: "export", icon: Download, group: "settings", segment: "settings/export", settingsGroup: "data" },
  { id: "import", icon: Upload, group: "settings", segment: "settings/import", settingsGroup: "data" },
  { id: "plugins", icon: Puzzle, group: "settings", segment: "settings/plugins", settingsGroup: "extend" },
  { id: "supervisor", icon: Eye, group: "settings", segment: "settings/supervisor", settingsGroup: "extend" },
  { id: "instanceSettings", icon: Building2, group: "settings", segment: "/instance/settings", settingsGroup: "instance" },
  { id: "instancePlugins", icon: Puzzle, group: "settings", segment: "/instance/plugins", settingsGroup: "instance" },
];

export const SETTINGS_GROUPS: readonly SettingsGroup[] = ["company", "data", "extend", "instance"];

/** Every page the palette can jump to, sidebar first. */
export const ALL_NAV_ITEMS: readonly NavItem[] = [...NAV_ITEMS, ...FOLDED_ITEMS, ...SETTINGS_ITEMS];

export const companyHref = (slug: string, segment: string): string => (segment.startsWith("/") ? segment : segment === "" ? `/c/${slug}` : `/c/${slug}/${segment}`);
