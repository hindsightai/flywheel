import {
  Activity,
  Bot,
  CircleAlert,
  Coins,
  FolderKanban,
  Gavel,
  Home,
  KeyRound,
  ListChecks,
  Network,
  Plug,
  Server,
  Settings,
  ShieldCheck,
  Users,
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
  LayoutDashboard,
  type LucideIcon,
} from "lucide-react";

export type NavId =
  | "home"
  | "needsYou"
  | "overview"
  | "tasks"
  | "projects"
  | "routines"
  | "agents"
  | "skills"
  | "connectors"
  | "browser"
  | "audit"
  | "decisions"
  | "org"
  | "cases"
  | "pipelines"
  | "learnings"
  | "chats"
  | "status"
  | "activity"
  | "costs"
  | "settings"
  | "stops"
  | "people"
  | "secrets"
  | "environments"
  | "tools"
  | "browsers"
  | "export"
  | "import"
  | "plugins"
  | "supervisor"
  | "instanceSettings"
  | "instancePlugins";

/** `rail` is the two rows above the teams; `company` is the block below them; `folded` is reachable from the palette and from inside other pages; `settings` is the settings area's own nav. */
export type NavGroup = "rail" | "company" | "folded" | "settings";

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
 * The two rows above the teams: where a person goes first, and what waits on them.
 *
 * UX spec section 4. The rail is read top to bottom and the person's own queue is the second thing on it,
 * because the one question they open the product with is what the team cannot do without them.
 */
export const RAIL_ITEMS: readonly NavItem[] = [
  { id: "home", icon: Home, group: "rail", segment: "overview" },
  { id: "needsYou", icon: CircleAlert, group: "rail", segment: "waiting" },
];

/**
 * The block under the teams. A deliverable belongs to a function, so there is no company-level deliverables row.
 * Agents is first: the person must find the agents they hired without typing the URL.
 */
export const COMPANY_ITEMS: readonly NavItem[] = [
  { id: "agents", icon: Bot, group: "company", segment: "agents" },
  { id: "connectors", icon: Plug, group: "company", segment: "connectors" },
  { id: "audit", icon: Activity, group: "company", segment: "audit" },
  { id: "settings", icon: Settings, group: "company", segment: "settings" },
];

export type TeamNavId = "teamDashboard" | "teamWaiting" | "teamBoard" | "teamPublished" | "teamRoutines";

/** Which number the row carries. Null for a row that carries none. */
export type TeamNavCount = "waiting" | "board" | "published" | "late";

/**
 * One row under a team.
 *
 * Every team gets the same five rows, so the rows are data and the team supplies the path. A row is dropped
 * when the traits say its page is absent: `needsGallery` takes Published work away from a team whose
 * functions review no output, or declare no type that leaves the company. The rail hides such a page rather
 * than linking to an empty one.
 */
export interface TeamNavItem {
  /** Also the `nav.<id>` message key. */
  id: TeamNavId;
  /** Appended to the team's path, or used as the company path when `teamScoped` is false. */
  segment: string;
  /** False for a row that opens a company-wide page. Routines is one: the routines page lists the whole organization. */
  teamScoped: boolean;
  count: TeamNavCount | null;
  /** True for a row the rail drops when no function in the team draws a gallery. */
  needsGallery: boolean;
}

export const TEAM_ITEMS: readonly TeamNavItem[] = [
  { id: "teamDashboard", segment: "", teamScoped: true, count: null, needsGallery: false },
  { id: "teamWaiting", segment: "waiting", teamScoped: true, count: "waiting", needsGallery: false },
  { id: "teamBoard", segment: "board", teamScoped: true, count: "board", needsGallery: false },
  { id: "teamPublished", segment: "published", teamScoped: true, count: "published", needsGallery: true },
  // Task 8.3: the count is the team's routines that missed their time.
  { id: "teamRoutines", segment: "routines", teamScoped: false, count: "late", needsGallery: false },
];

/** Pages with a route and a palette entry but no rail slot. Each is reached from the palette or from inside a page. */
export const FOLDED_ITEMS: readonly NavItem[] = [
  { id: "overview", icon: LayoutDashboard, group: "folded", segment: "overview" },
  { id: "tasks", icon: ListChecks, group: "folded", segment: "tasks" },
  { id: "projects", icon: FolderKanban, group: "folded", segment: "projects" },
  { id: "routines", icon: Repeat, group: "folded", segment: "routines" },
  { id: "skills", icon: BookOpen, group: "folded", segment: "skills" },
  { id: "browser", icon: Globe, group: "folded", segment: "browser" },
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
  /** UX spec 5.8 lists this first: the acts each function waits on a person for, and how often each one waits. */
  { id: "stops", icon: Gavel, group: "settings", segment: "settings/stops", settingsGroup: "company" },
  { id: "people", icon: Users, group: "settings", segment: "settings/access", settingsGroup: "company" },
  { id: "secrets", icon: KeyRound, group: "settings", segment: "settings/secrets", settingsGroup: "company" },
  { id: "environments", icon: Server, group: "settings", segment: "settings/environments", settingsGroup: "company" },
  { id: "tools", icon: ShieldCheck, group: "settings", segment: "settings/tools", settingsGroup: "company" },
  { id: "browsers", icon: Globe, group: "settings", segment: "settings/browsers", settingsGroup: "company" },
  { id: "export", icon: Download, group: "settings", segment: "settings/export", settingsGroup: "data" },
  { id: "import", icon: Upload, group: "settings", segment: "settings/import", settingsGroup: "data" },
  { id: "plugins", icon: Puzzle, group: "settings", segment: "settings/plugins", settingsGroup: "extend" },
  { id: "supervisor", icon: Eye, group: "settings", segment: "settings/supervisor", settingsGroup: "extend" },
  { id: "instanceSettings", icon: Building2, group: "settings", segment: "/instance/settings", settingsGroup: "instance" },
  { id: "instancePlugins", icon: Puzzle, group: "settings", segment: "/instance/plugins", settingsGroup: "instance" },
];

export const SETTINGS_GROUPS: readonly SettingsGroup[] = ["company", "data", "extend", "instance"];

/**
 * Every page the palette can jump to, rail first. Each page is listed once: `settings` is in the organization
 * block and in the settings nav, and the first one wins.
 */
export const ALL_NAV_ITEMS: readonly NavItem[] = [...RAIL_ITEMS, ...COMPANY_ITEMS, ...FOLDED_ITEMS, ...SETTINGS_ITEMS].filter(
  (item, index, all) => all.findIndex((other) => other.id === item.id) === index,
);

export const companyHref = (slug: string, segment: string): string => (segment.startsWith("/") ? segment : segment === "" ? `/c/${slug}` : `/c/${slug}/${segment}`);

/** A team's own path, and the rows under it. */
export const teamHref = (slug: string, teamSlug: string, segment = ""): string => (segment === "" ? `/c/${slug}/teams/${teamSlug}` : `/c/${slug}/teams/${teamSlug}/${segment}`);

export const teamNavHref = (slug: string, teamSlug: string, item: TeamNavItem): string => (item.teamScoped ? teamHref(slug, teamSlug, item.segment) : companyHref(slug, item.segment));

/** One business function's page. Functions are listed flat under a plain label, so this is a row like any other. */
export const functionHref = (slug: string, functionSlug: string): string => `/c/${slug}/f/${functionSlug}`;

/** The catalog, and one category of it. Picking a solution is how a person adds a team. */
export const catalogHref = (organizationSlug: string, category?: string): string =>
  category ? `/catalog/${organizationSlug}?category=${category}` : `/catalog/${organizationSlug}`;

/** One deliverable, open for review. */
export const reviewHref = (slug: string, caseId: string): string => `/c/${slug}/review/${caseId}`;

/** True on every page of an organization's settings area, where the settings menu stands in for the rail (P8). */
export function inSettings(slug: string, pathname: string): boolean {
  const root = companyHref(slug, "settings");
  return pathname === root || pathname.startsWith(`${root}/`);
}
