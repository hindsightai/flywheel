import {
  Activity,
  Bot,
  CircleAlert,
  CircleArrowUp,
  Coins,
  FolderKanban,
  Home,
  KeyRound,
  ListChecks,
  Network,
  Plug,
  Server,
  Settings,
  ShieldCheck,
  MessagesSquare,
  Gauge,
  Repeat,
  GraduationCap,
  BookOpen,
  Download,
  Upload,
  Puzzle,
  Eye,
  Globe,
  Building2,
  LayoutDashboard,
  LayoutGrid,
  Send,
  SquareKanban,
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
  | "org"
  | "learnings"
  | "chats"
  | "status"
  | "activity"
  | "costs"
  | "settings"
  | "secrets"
  | "environments"
  | "tools"
  | "browsers"
  | "export"
  | "import"
  | "plugins"
  | "supervisor"
  | "instanceSettings"
  | "instancePlugins"
  | "updates";

/** `rail` is the two rows above the team dropdown; `folded` is reachable from the palette and from inside other pages; `settings` is the settings area's own nav. */
export type NavGroup = "rail" | "folded" | "settings";

/** The blocks of the settings nav. `advanced` holds the technical pages, behind a closed disclosure. */
export type SettingsGroup = "company" | "data" | "extend" | "advanced";

export interface NavItem {
  /** Also the `nav.<id>` message key. */
  id: NavId;
  icon: LucideIcon;
  group: NavGroup;
  /** URL segment under /c/[slug]/, "" for the company root, or an absolute path when it starts with "/". */
  segment: string;
  /** Settings items only: which block of the settings nav they sit in. */
  settingsGroup?: SettingsGroup;
  /** Shown only when the server runs a released version. A server that runs from a checkout has nothing to update. */
  needsRelease?: boolean;
}

/**
 * The two rows under Search: where a person goes first, and what waits on them.
 *
 * UX spec section 4. The rail is read top to bottom and the person's own queue is the second thing on it,
 * because the one question they open the product with is what the team cannot do without them.
 *
 * Home is the one start, and it opens where `/c/<slug>` lands. With two teams or more, that is the organization
 * overview. With one team, it is the dashboard of that team. The rail supplies that path, so the segment here is
 * the organization root, which redirects to the same page. The organization overview is also in the palette.
 */
export const RAIL_ITEMS: readonly NavItem[] = [
  { id: "home", icon: Home, group: "rail", segment: "" },
  { id: "needsYou", icon: CircleAlert, group: "rail", segment: "waiting" },
];

/**
 * The rows under one team in the rail. The rail leaves out Waiting on you, because the organization row counts it.
 * The team's dashboard has no row, because Home opens it.
 */
export type TeamNavId = "teamWork" | "teamWaiting" | "teamBoard" | "teamPublished";

/** Which number the row carries. Null for a row that carries none. */
export type TeamNavCount = "work" | "waiting" | "board" | "published";

/**
 * One row under a team.
 *
 * Every team gets the same rows, so the rows are data and the team supplies the path. A row is dropped
 * when the traits say its page is absent: `needsGallery` takes Published work away from a team whose
 * functions review no output, or declare no type that leaves the organization. The menu hides such a page
 * rather than linking to an empty one.
 */
export interface TeamNavItem {
  /** Also the `nav.<id>` message key. */
  id: TeamNavId;
  icon: LucideIcon;
  /** Appended to the team's path. */
  segment: string;
  count: TeamNavCount | null;
  /** True for a row the menu drops when no function in the team draws a gallery. */
  needsGallery: boolean;
}

export const TEAM_ITEMS: readonly TeamNavItem[] = [
  { id: "teamWork", icon: LayoutGrid, segment: "work", count: "work", needsGallery: false },
  { id: "teamWaiting", icon: CircleAlert, segment: "waiting", count: "waiting", needsGallery: false },
  { id: "teamBoard", icon: SquareKanban, segment: "board", count: "board", needsGallery: false },
  { id: "teamPublished", icon: Send, segment: "published", count: "published", needsGallery: true },
];

/** Pages with a route and a palette entry but no rail slot. Each is reached from the palette or from inside a page. */
export const FOLDED_ITEMS: readonly NavItem[] = [
  { id: "overview", icon: LayoutDashboard, group: "folded", segment: "overview" },
  { id: "tasks", icon: ListChecks, group: "folded", segment: "tasks" },
  { id: "projects", icon: FolderKanban, group: "folded", segment: "projects" },
  { id: "routines", icon: Repeat, group: "folded", segment: "routines" },
  { id: "skills", icon: BookOpen, group: "folded", segment: "skills" },
  { id: "browser", icon: Globe, group: "folded", segment: "browser" },
  { id: "org", icon: Network, group: "folded", segment: "org" },
  { id: "learnings", icon: GraduationCap, group: "folded", segment: "audit?tab=learnings" },
  { id: "chats", icon: MessagesSquare, group: "folded", segment: "chats" },
  { id: "status", icon: Gauge, group: "folded", segment: "audit?tab=watch" },
  { id: "costs", icon: Coins, group: "folded", segment: "audit?tab=costs" },
];

/**
 * The settings area's left nav.
 *
 * Agents, Connectors and Audit moved here from the rail on 2026-11-01. Their routes did not change. The rail
 * shows what the person wants to see, and configuration is in Settings.
 */
export const SETTINGS_ITEMS: readonly NavItem[] = [
  { id: "settings", icon: Settings, group: "settings", segment: "settings", settingsGroup: "company" },
  { id: "agents", icon: Bot, group: "settings", segment: "agents", settingsGroup: "company" },
  { id: "connectors", icon: Plug, group: "settings", segment: "connectors", settingsGroup: "company" },
  { id: "audit", icon: Activity, group: "settings", segment: "audit", settingsGroup: "company" },
  { id: "secrets", icon: KeyRound, group: "settings", segment: "settings/secrets", settingsGroup: "company" },
  { id: "updates", icon: CircleArrowUp, group: "settings", segment: "settings/updates", settingsGroup: "company", needsRelease: true },
  { id: "supervisor", icon: Eye, group: "settings", segment: "settings/supervisor", settingsGroup: "advanced" },
  { id: "environments", icon: Server, group: "settings", segment: "settings/environments", settingsGroup: "advanced" },
  { id: "tools", icon: ShieldCheck, group: "settings", segment: "settings/tools", settingsGroup: "advanced" },
  { id: "browsers", icon: Globe, group: "settings", segment: "settings/browsers", settingsGroup: "advanced" },
  { id: "export", icon: Download, group: "settings", segment: "settings/export", settingsGroup: "data" },
  { id: "import", icon: Upload, group: "settings", segment: "settings/import", settingsGroup: "data" },
  { id: "plugins", icon: Puzzle, group: "settings", segment: "settings/plugins", settingsGroup: "extend" },
  { id: "instanceSettings", icon: Building2, group: "settings", segment: "/instance/settings", settingsGroup: "advanced" },
  { id: "instancePlugins", icon: Puzzle, group: "settings", segment: "/instance/plugins", settingsGroup: "advanced" },
];

/** The groups the settings nav always shows. Advanced follows them, closed until the person opens it. */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = ["company", "data", "extend"];

/**
 * Every page the palette can jump to, rail first. Each page is listed once, and the first one wins. A page that
 * needs a released version is left out, because the palette does not know the version.
 */
export const ALL_NAV_ITEMS: readonly NavItem[] = [...RAIL_ITEMS, ...FOLDED_ITEMS, ...SETTINGS_ITEMS].filter(
  (item, index, all) => !item.needsRelease && all.findIndex((other) => other.id === item.id) === index,
);

export const companyHref = (slug: string, segment: string): string => (segment.startsWith("/") ? segment : segment === "" ? `/c/${slug}` : `/c/${slug}/${segment}`);

/** A team's own path, and the rows under it. */
export const teamHref = (slug: string, teamSlug: string, segment = ""): string => (segment === "" ? `/c/${slug}/teams/${teamSlug}` : `/c/${slug}/teams/${teamSlug}/${segment}`);

/**
 * The team a path is inside, as the rail reads it.
 *
 * `/c/<slug>/teams/<teamSlug>` and every page below it name the team. `/c/<slug>/f/<functionSlug>` names a
 * business function, `/c/<slug>/work/<id>` names a work product, and `/c/<slug>/tasks/<identifier>` and
 * `/c/<slug>/review/<identifier>` name a task. The caller finds the team that holds each. Any other path is not
 * inside a team.
 */
export function teamOfPath(
  slug: string,
  pathname: string,
): { teamSlug: string } | { functionSlug: string } | { workProductId: string } | { taskIdentifier: string } | null {
  const team = pathname.match(new RegExp(`^/c/${slug}/teams/([^/?#]+)`));
  if (team) return { teamSlug: team[1]! };
  const fn = pathname.match(new RegExp(`^/c/${slug}/f/([^/?#]+)`));
  if (fn) return { functionSlug: fn[1]! };
  const workProduct = pathname.match(new RegExp(`^/c/${slug}/work/([^/?#]+)`));
  if (workProduct) return { workProductId: workProduct[1]! };
  const task = pathname.match(new RegExp(`^/c/${slug}/(?:tasks|review)/([^/?#]+)`));
  if (task) return { taskIdentifier: decodeURIComponent(task[1]!) };
  return null;
}

/** One business function's page. Functions are listed flat under a plain label, so this is a row like any other. */
export const functionHref = (slug: string, functionSlug: string): string => `/c/${slug}/f/${functionSlug}`;

/**
 * Where the agent pages sit. Opened from a team, an agent page and its runs stay inside the team, so the rail
 * keeps the team. Without a team they sit in the settings area.
 */
export const agentsHref = (slug: string, teamSlug?: string | undefined): string => (teamSlug ? `/c/${slug}/teams/${teamSlug}/agents` : `/c/${slug}/agents`);

/**
 * An agent's one page. An agent a team holds lives inside that team, so the rail keeps the team. An agent no team
 * holds lives in the organization's agents area.
 */
export const agentPageHref = (slug: string, agentId: string, teams: readonly { slug: string; agentIds: readonly string[] }[]): string =>
  `${agentsHref(slug, teams.find((team) => team.agentIds.includes(agentId))?.slug)}/${agentId}`;

/** The plan of one business function. */
export const planHref = (slug: string, functionSlug: string): string => `${functionHref(slug, functionSlug)}/plan`;

/** The catalog, and one category of it. Picking a solution is how a person adds a team. */
export const catalogHref = (organizationSlug: string, category?: string): string =>
  category ? `/catalog/${organizationSlug}?category=${category}` : `/catalog/${organizationSlug}`;

/** One deliverable task, open for review. Pass its identifier, such as MEDA-387. */
/** The review page of a task. `requestId` names the request to decide, when the task holds more than one. */
export const reviewHref = (slug: string, taskIdentifier: string, requestId?: string): string => `/c/${slug}/review/${taskIdentifier}${requestId ? `?request=${requestId}` : ""}`;

/** The segments whose pages draw the settings nav: Settings, Agents, Connectors, Audit and the plugin pages (`p`). */
export const SETTINGS_AREA_SEGMENTS: readonly string[] = ["settings", "agents", "connectors", "audit", "p"];

/** True on every page of an organization's settings area, which draws the settings sections beside the rail. */
export function inSettings(slug: string, pathname: string): boolean {
  return SETTINGS_AREA_SEGMENTS.some((segment) => {
    const root = companyHref(slug, segment);
    return pathname === root || pathname.startsWith(`${root}/`);
  });
}
