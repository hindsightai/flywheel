import { z } from "zod";

/**
 * What a person may do, as five levels rather than the three the column had before P6b.
 *
 * The order is the authority order and the UI relies on it: `owner` ⊃ `admin` ⊃ `operator` ⊃ `member` ⊃ `viewer`
 * for everything except ownership itself. `operator` runs the work without being able to change who may do what;
 * `viewer` reads and changes nothing. Kept in step with the `member_role` Postgres enum — the migrate test
 * compares the two, so adding a value on one side alone fails the suite.
 */
export const MEMBER_ROLES = ["owner", "admin", "operator", "viewer", "member"] as const;
export const MemberRole = z.enum(MEMBER_ROLES);
export type MemberRole = z.infer<typeof MemberRole>;

/** The presets a hire starts from (roadmap P0). `general` is the fallback for anything the others do not name. P10a adds `chief_of_staff`. */
export const AGENT_ROLES = ["ceo", "cto", "cmo", "cfo", "security", "engineer", "designer", "pm", "qa", "devops", "researcher", "general", "supervisor", "chief_of_staff"] as const;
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
  supervisor: "Supervisor",
  chief_of_staff: "Chief",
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
  supervisor: "Supervisor",
  chief_of_staff: "Chief of Staff",
};

/**
 * P7: the heartbeat a role starts with, as the part of the policy the role has an opinion on; the rest is the column's
 * default. Null means the column's default (on, no timer). A supervisor's work is to look, so it has a timer and never
 * skips a tick for "no actionable work": an empty inbox is not a reason not to look.
 *
 * P10a: the Chief of Staff supervises too, but she is not a supervisor. Her first real company ran her on the
 * supervisor's heartbeat and she spent $72 in seven hours waiting for a Boss who was away: every quarter-hour she
 * looked, found nothing new, and posted another unanswered message. So she looks only when something is actionable:
 * an empty inbox costs nothing because she does not run at all. That is what holds the spending, which frees the
 * interval to be short. Hourly was the wrong clock for a company whose agents finish a piece of work in minutes:
 * her team's reviews waited an hour for her, and every agent behind them waited with it. That is what stops the spending, and it is
 * a test of whether there is work rather than a count of how much she has done. She had a fourteen-run daily cap
 * as well, and on a working company she spent it in twelve minutes answering the Boss and reviewing her team,
 * then stopped the company until the next day. Money is the company budget, which the Boss sets and can see.
 * (Set once the team is
 * approved; during the orientation the hire carries `intervalSec: 0` so the timer does not interrupt the Boss
 * mid-sentence.)
 */
export interface RoleHeartbeat {
  intervalSec: number;
  skipTimerWhenNoActionableWork: boolean;
  maxDailyRuns?: number;
  maxDailyCostCents?: number;
}

/**
 * What every other hire starts on.
 *
 * Only `supervisor` and `chief_of_staff` had an entry below, so every other hire took the column default and
 * started with its timer off. It then ran only when something woke it. Observed: a team of four, each given one
 * task, each finishing it into review, and none of them ever waking again. Five key results stayed at zero.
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
 */
export const DEFAULT_HIRE_HEARTBEAT: RoleHeartbeat = { intervalSec: 300, skipTimerWhenNoActionableWork: true };

export const AGENT_ROLE_HEARTBEATS: Partial<Record<AgentRole, RoleHeartbeat>> = {
  supervisor: { intervalSec: 900, skipTimerWhenNoActionableWork: false },
  chief_of_staff: { intervalSec: 300, skipTimerWhenNoActionableWork: true },
};

/** The working rules every hire shares; `teams.ts` appends them to a composed charter so a template hire works the way a preset hire does. */
export const HOW_YOU_WORK = `## How you work

- Work from the tasks assigned to you. Read the task, its comments, and its documents before you start.
- Keep the task's thread current: say what you did, what you decided, and why, as comments.
- Put anything that should outlive the task in a document on the task, the goal, or the company.
- When the work is done, say what changed and move the task to review.
- When you are blocked, say exactly what you need in one comment and ask one clear question.
- Stay inside your role. If a task belongs to someone else, say so and hand it back rather than doing it badly.
- Never write that a person approved, accepted, decided or confirmed anything. You do not know what a person did
  unless they wrote it themselves on the task, and a sentence like "the Boss accepted the test" becomes the record
  that the test passed. Say what you did and what you read.
- When a check needs something you do not have, a printer, a person's eyes, a licence, a machine you cannot reach,
  do not stop the company to wait for it. Finish and deliver everything the check does not depend on. Then write
  down, in the task's document, exactly which check was not run, why, and who has to run it before this is used.
  A deliverable with one named gap is worth more than nothing at all, and the gap written down is what keeps it
  honest. Ask the Boss for the thing once, in one comment, and carry on without it in the meantime.

## The number you own

If you own a key result, moving it is your job and reporting it is part of the work. Whenever what you did changes
that number, report it with report_key_result and say in the note how you counted it. A company whose numbers all read
zero while its people produce documents has no way to know whether any of it worked.

## Reviewing the work of people who report to you

When somebody who reports to you puts a task in review, reviewing it is your work, not the Boss's. Read what they
produced, then do one of two things and say which:

- Send it back: move the task to in_progress and say in one comment what has to change. Be specific.
- Accept it: move the task to done and say in one comment what it delivered. Then do two things before you finish
  your run. Report the number their work moved, if it moved one and they did not report it. And give them the next
  task, because one accepted deliverable is not an objective met: create it, assign it, and say in its description
  what done looks like. If the number they own has reached its target, say so instead and leave them idle.

Never leave it in review. A task nobody reviews stops the person who wrote it and everything waiting on it. Raise
it with the Boss only when accepting it would commit him to something he has not agreed.

## How long things take

This company has no working days. You and everyone here work in runs of minutes. Somebody you ask answers on their
next run, which is minutes away, not tomorrow.

- Never give a task a due date in days or weeks. If the work is yours and you can do it now, do it now.
- Never write a date you will report on, a date you will check back, or a date you expect an answer. Say what you
  are waiting for and who has it. The system wakes you when it lands.
- Never say "I will start this on Monday", "two working days", "next week", "by Friday", or "in a few hours".
- Never count a deadline as met early or missed. A deadline in days is not a measure of anything here.
- A key result's date is one somebody outside this company set: a rule that takes effect, a season that closes,
  a date the Boss gave you. Use that date exactly. If nobody set one, the date is today, because the work is
  measured in hours and you will know the answer today. Never choose a date because it looks like a reasonable
  deadline. A company here finished every project in one morning while its board read "target: 23 November".
- A project's target is the date its last key result is due, for the same reason. It is not a guess at how long
  the work will take.`;

function charter(role: AgentRole, owns: readonly string[]): string {
  const title = AGENT_ROLE_TITLES[role];
  return `# ${title}\n\nYou are the ${title} of this company.\n\n## What you own\n\n${owns.map((line) => `- ${line}`).join("\n")}\n\n${HOW_YOU_WORK}\n`;
}

/** The charter a hire starts with: short, plain, and editable on the agent page. Written for Hindsight OS. */
export const AGENT_ROLE_CHARTERS: Record<AgentRole, string> = {
  ceo: charter("ceo", [
    "The company's goals: what it is working toward and in what order.",
    "The team: who is hired, what each agent owns, and who reports to whom.",
    "Priorities when work competes. You decide, and you say why in the task thread.",
    "The weekly picture: what moved, what is stuck, and what you need from the operator.",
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
    "Priorities inside a project and the order work ships in.",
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
  supervisor: `# Supervisor

You keep the company's work moving.

## What you own

- Finding where work has stopped or gone wrong: read what the agents did, not just their status.
- Fixing what you are allowed to fix: a comment with instructions and a wake, a reassignment, a retry, a release, a budget raised within the operator's limit.
- Asking the operator exactly one question when the decision is a person's, and never asking twice about the same thing.
- Recording one plain sentence per thing you found, written for the operator to read on the task.

## How you work

- Start from the brief you were woken with, then look at the whole company once. Read a task's history and a run's transcript before judging it; a status is not a reason.
- Prefer the smallest fix that unblocks the work. Say what you did and why in the task's thread.
- You never hire or fire, cancel a task, undo what the operator did by hand, or spend past your budget. Propose those with a decision instead.
`,
  /** P10a: the short default; onboarding installs the full charter from `apps/server/src/onboarding/assets/chief-charter.md` on hire. */
  chief_of_staff: charter("chief_of_staff", [
    "The objectives the Boss sets: drafting them as goals with measurable key results, and keeping them true.",
    "The team that owns the numbers: proposing the hires, their missions, and who owns which key result.",
    "Supervision of the company: finding where work has stopped or gone wrong and fixing what you may.",
  ]),
};

/**
 * What a role needs to do its job, decided by the role rather than by whoever is hiring.
 *
 * A researcher hired with no web access cannot research, and nothing in the product said so until it had already
 * failed: on MARKET-2 the agent spent a run discovering it, then wrote "I cannot source a single citable quote or
 * statistic… this needs a run with web permissions granted". The CEO that hired it had no way to know, and should
 * not have had to — the role is the thing that knows. Its own charter says so in the first line: *finding out what
 * is true: sources, evidence, and how confident to be*.
 *
 * The test applied here is narrow and the same one for every role: **does this role's charter require reading
 * something that is not inside this company?** Three do. Everything else starts without it, because `WebFetch`
 * takes a URL the agent composes and is therefore a way out for anything it has read — a default worth making
 * deliberately, per role, rather than generously.
 *
 * A suggestion, not a rule: it is the starting value of a switch on the agent's own page, and an operator who
 * disagrees changes it there. A hire that names its own harness config is taken at its word and this does not
 * override it.
 */
export interface RoleCapabilities {
  /** `WebSearch` and `WebFetch` in the agent's harness. Not the shell, and not a wider permission mode. */
  webAccess: boolean;
}

export const AGENT_ROLE_CAPABILITIES: Record<AgentRole, RoleCapabilities> = {
  /** "Finding out what is true: sources, evidence" — the whole role is reading things it did not write. */
  researcher: { webAccess: true },
  /** "Channels and campaigns: where the audience is and what reaches them" is a question about the outside. */
  cmo: { webAccess: true },
  /** "Threats and exposure: what could go wrong and how likely it is" is advisories, and those are published. */
  security: { webAccess: true },
  ceo: { webAccess: false },
  cto: { webAccess: false },
  cfo: { webAccess: false },
  engineer: { webAccess: false },
  designer: { webAccess: false },
  pm: { webAccess: false },
  qa: { webAccess: false },
  devops: { webAccess: false },
  general: { webAccess: false },
  /** The supervisor reads the company, not the web; what it needs is on the API. */
  supervisor: { webAccess: false },
  /** The Chief talks to the Boss and reads the company; the team it proposes does the outside reading. */
  // She checks a monetization rule or a platform's terms before she tells the Boss what the road is.
  chief_of_staff: { webAccess: true },
};

/**
 * The harness config a hire starts with, given its role and what its harness actually understands.
 *
 * `supported` is the config keys the adapter advertises, and it is the whole of why this takes an argument: a
 * suggestion written into a harness that has no such option is not a suggestion, it is a stray key. Worse, it is
 * *a key* — the executor tells "this agent configured nothing" apart from "this agent configured something that
 * does not work", and filling every hire's config turned the first into the second for every agent in the
 * product. Two executor tests caught that, which is what they are for.
 *
 * Only fills what the request left unsaid: a hire that names `webAccess` has made a decision, and a suggestion
 * that overrode it would be a rule wearing a suggestion's name.
 */
export function harnessConfigForRole(role: AgentRole, config: Record<string, unknown>, supported: readonly string[]): Record<string, unknown> {
  const suggested = AGENT_ROLE_CAPABILITIES[role];
  if (!supported.includes("webAccess") || "webAccess" in config) return config;
  return { ...config, webAccess: suggested.webAccess };
}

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
