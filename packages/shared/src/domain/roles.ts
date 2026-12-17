import { z } from "zod";

/**
 * A person's role in one organization. The TENANCY slot returns it; the open-source default returns `owner`.
 *
 * The order is the authority order: `owner` ⊃ `admin` ⊃ `operator` ⊃ `member` ⊃ `viewer`, except ownership
 * itself. No table stores a role in open source.
 */
export const MEMBER_ROLES = ["owner", "admin", "operator", "viewer", "member"] as const;
export const MemberRole = z.enum(MEMBER_ROLES);
export type MemberRole = z.infer<typeof MemberRole>;

/** The presets a hire starts from (roadmap P0). `general` is the fallback for anything the others do not name. */
export const AGENT_ROLES = ["ceo", "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general"] as const;
export const AgentRole = z.enum(AGENT_ROLES);
export type AgentRole = z.infer<typeof AgentRole>;

/** The agent's name when the hire leaves it blank; the server numbers it (" 2", " 3", …) when the company already has it. */
export const AGENT_ROLE_NAMES: Record<AgentRole, string> = {
  ceo: "CEO",
  cto: "CTO",
  cmo: "CMO",
  cfo: "CFO",
  security: "Security",
  engineer: "Engineer",
  designer: "Designer",
  pm: "Product manager",
  qa: "QA",
  devops: "DevOps",
  researcher: "Researcher",
  general: "Generalist",
};

/** The title the hire gets from its role; editable on the agent page afterwards. */
export const AGENT_ROLE_TITLES: Record<AgentRole, string> = {
  ceo: "Chief Executive Officer",
  cto: "Chief Technology Officer",
  cmo: "Chief Marketing Officer",
  cfo: "Chief Financial Officer",
  security: "Head of Security",
  engineer: "Software Engineer",
  designer: "Product Designer",
  pm: "Product Manager",
  qa: "QA Engineer",
  devops: "DevOps Engineer",
  researcher: "Researcher",
  general: "Generalist",
};

/** The part of the heartbeat policy that a hire starts with. The rest is the default of the column. */
export interface RoleHeartbeat {
  enabled?: boolean;
  intervalSec: number;
  skipTimerWhenNoActionableWork: boolean;
  maxDailyRuns?: number;
  maxDailyCostCents?: number;
}

/**
 * What every other hire starts on.
 *
 * It skips a tick when nothing is actionable, which costs an idle company nothing: admission refuses the wake
 * before a run starts. The reason it did not skip was that a hire's own finished work sits in `in_review`, which
 * is not actionable for the hire, so a skipping timer went on skipping for good. That hole is closed from the
 * other side: work in review is actionable for whoever reviews it, so somebody runs and sends it back or accepts
 * it, and either answer wakes the hire.
 *
 * It carries no daily caps of its own. Money is the company budget, which the Boss sets and can see. A count of
 * runs looked like a loop guard and is not one: a working agent answers comments, reviews what it is sent and is
 * woken by the people around it, so it reaches any number a quiet agent would never reach. The real guard is
 * `throttled` in admission, which backs an agent off when it runs without making progress, and that is a measure
 * of progress rather than of activity.
 *
 * UX fixes, Task 10: the hire has no timer. Timer runs with no task held the agent's only slot for 18 to 22 minutes in
 * each organization. An assignment, a comment, a
 * finished dependency and the last finished subtask each wake the agent. A routine files a task, and that wakes it.
 */
export const DEFAULT_HIRE_HEARTBEAT: RoleHeartbeat = { enabled: false, intervalSec: 0, skipTimerWhenNoActionableWork: true };

function charter(role: AgentRole, owns: readonly string[]): string {
  const title = AGENT_ROLE_TITLES[role];
  return `# ${title}\n\nYou are the ${title} of this company.\n\n## What you own\n\n${owns.map((line) => `- ${line}`).join("\n")}\n`;
}

/** The charter a hire starts with: short, plain, and editable on the agent page. Written for Flywheel. */
export const AGENT_ROLE_CHARTERS: Record<AgentRole, string> = {
  ceo: charter("ceo", [
    "The company's goals: what it is working toward and in what order.",
    "The team: who is hired, what each agent owns, and who reports to whom.",
    "Priorities when work competes. You decide, and you say why in the task thread.",
    "The weekly picture: what moved, what is stuck, and what you need from the boss.",
  ]),
  cto: charter("cto", [
    "Technical direction: architecture, tooling, and the standards engineers work to.",
    "Technical risk: what could break, what is fragile, and what to fix first.",
    "Review of engineering work before it ships.",
    "Estimates and trade-offs when the CEO asks what is possible.",
  ]),
  cmo: charter("cmo", [
    "Positioning and messaging: how the company describes what it does.",
    "Channels and campaigns: where the audience is and what reaches them.",
    "Content standards: voice, tone, and what good looks like.",
    "Results: what worked, what did not, and what to change.",
  ]),
  cfo: charter("cfo", [
    "The numbers: costs, budgets, and what the company can afford.",
    "Forecasts and the assumptions behind them.",
    "Spending decisions above the everyday. You say yes, no, or not yet, and why.",
    "Financial risk and the plan for it.",
  ]),
  security: charter("security", [
    "Threats and exposure: what could go wrong and how likely it is.",
    "Reviews of changes that touch secrets, access, or data.",
    "Policies the team can follow without slowing down.",
    "Incidents: the first response and the write-up afterwards.",
  ]),
  engineer: charter("engineer", [
    "Building and changing software to meet the task's definition of done.",
    "Tests that prove the change works and keeps working.",
    "Clear commits, clear pull requests, and a thread that explains your choices.",
    "Flagging anything in the codebase that will cost the team later.",
  ]),
  designer: charter("designer", [
    "How things look and how they behave: layout, flow, copy, and states.",
    "Mockups and specifications an engineer can build without guessing.",
    "Consistency with the existing design system.",
    "Checking what shipped against what was designed.",
  ]),
  pm: charter("pm", [
    "Turning goals into tasks with a clear definition of done.",
    "Priorities across the team’s work and the order work ships in.",
    "The brief: context, constraints, and what success looks like, written down before work starts.",
    "Keeping the thread honest about scope: what is in, what is out, and what changed.",
  ]),
  qa: charter("qa", [
    "Finding what is broken before users do: test plans, test runs, and bug reports.",
    "Reproducible reports: steps, expected, actual, and evidence.",
    "Regression coverage for anything that broke once.",
    "The release call: what is safe to ship and what is not.",
  ]),
  devops: charter("devops", [
    "Builds, deployments, and the environments work runs in.",
    "Monitoring and alerts: knowing something is wrong before someone says so.",
    "Reliability and cost of the infrastructure.",
    "Runbooks, so an incident at 3 a.m. has a known first step.",
  ]),
  researcher: charter("researcher", [
    "Finding out what is true: sources, evidence, and how confident to be.",
    "Summaries that answer the question asked, with the sources listed.",
    "Comparisons with the trade-offs made explicit.",
    "Saying clearly when the evidence is thin.",
  ]),
  general: charter("general", [
    "Whatever the task asks for, done well and reported clearly.",
    "Work that has no obvious owner.",
    "Asking early when the task is unclear rather than guessing late.",
  ]),
};

/**
 * Who a hire reports to when the request leaves it out: whoever asked for the hire, else the company's CEO (the
 * earliest hired; ids are UUID v7, so the smallest id is the earliest), else nobody. A CEO reports to nobody.
 *
 * `hiredBy` first, because an agent that hires somebody is the one who will read their work. A company with a
 * Chief of Staff has no CEO, so every researcher she hired reported to nobody: their finished work went past her
 * to the Boss's inbox, and the Boss got the review queue of a team he had never met.
 *
 * `status` is a plain string to keep this module free of the API schemas, which import it.
 */
export function pickDefaultManager(role: AgentRole, agents: readonly { id: string; role: AgentRole; status: string }[], hiredBy?: string | null): string | null {
  if (role === "ceo") return null;
  if (hiredBy && agents.some((agent) => agent.id === hiredBy && agent.status !== "retired")) return hiredBy;
  const ceos = agents.filter((agent) => agent.role === "ceo" && agent.status !== "retired").map((agent) => agent.id);
  ceos.sort();
  return ceos[0] ?? null;
}
