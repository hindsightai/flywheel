import { GOAL_WARNING_WORDS, PACING_DEFAULTS, type FunctionRecords } from "@hindsight-os/shared";
import { numberWords, paceWords } from "../../services/pace";
import type { OutcomeGoal, OutcomeOfRun, OutcomePage } from "./input";
import { oneLine, quotedWhole } from "./safe-text";

export const PAGE_READ_LINE = "Read it with read_team_page and this id.";

/**
 * Plan 2026-11-24, Task G2: "## Your team, from its records", for the lead. The agents with their stages, the routines,
 * the running tests and the open hypotheses. A list with no items is left out, and the section with no list.
 * Agents wrote the questions and the hypotheses, so the section quotes them as data.
 */
export function recordsSection(records: FunctionRecords | null | undefined): string[] {
  if (!records) return [];
  const lists: string[] = [];
  const list = <T>(title: string, items: readonly T[], lineOf: (item: T) => string) => {
    if (items.length > 0) lists.push(title, ...items.map((item) => `- ${lineOf(item)}`));
  };
  list("Agents:", records.agents, (agent) => `${oneLine(agent.name)}: ${agent.stages.length > 0 ? `owns ${agent.stages.map(oneLine).join(", ")}` : "owns no stage"}.`);
  list("Routines:", records.routines, (routine) => {
    const when = routine.schedule ? routine.schedule.charAt(0).toLowerCase() + routine.schedule.slice(1) : "no schedule";
    const who = routine.agentName ? `, ${oneLine(routine.agentName)}` : "";
    const skills = routine.skills.length > 0 ? ` Skills: ${routine.skills.join(", ")}.` : "";
    return `${oneLine(routine.name)}: ${when}${who}.${skills}${routine.enabled ? "" : " It is turned off."}`;
  });
  list("Running experiments:", records.experiments, (experiment) => `${JSON.stringify(experiment.question)}, review on ${experiment.reviewOn}.`);
  list("Open hypotheses:", records.hypotheses, (h) => `${JSON.stringify(h.title)}: ${JSON.stringify(h.statement)} (${h.status})`);
  if (lists.length === 0) return [];
  return ["", "## Your team, from its records", "These are records. To change one, use its tool.", "", ...lists];
}

const shown = numberWords;

const goalLine = (goal: OutcomeGoal): string => `Goal ${goal.id}: ${goal.measureKey} from ${shown(goal.startValue)} to ${shown(goal.target)} by ${goal.endOn}.`;

/**
 * PRD 4.15.5: the blocks of the pages, by goal id ("" for the pages of the function). The pages share `maxChars` in
 * their order. A page that does not fit whole is listed by name and id.
 */
function pageBlocks(pages: readonly OutcomePage[], maxChars: number): Map<string, string[]> {
  const blocks = new Map<string, string[]>();
  let room = maxChars;
  for (const page of pages) {
    const refreshed = page.lastRefreshedAt ? `last refreshed ${page.lastRefreshedAt}` : "not refreshed yet";
    const heading = `#### ${JSON.stringify(page.name)} (page ${page.id}, ${refreshed})`;
    const body = quotedWhole(page.content);
    const size = heading.length + body.length + 2;
    const key = page.goalId ?? "";
    const list = blocks.get(key) ?? [];
    if (size <= room) {
      room -= size;
      list.push("", heading, body);
    } else list.push("", `- ${JSON.stringify(page.name)} (page ${page.id}). ${PAGE_READ_LINE}`);
    blocks.set(key, list);
  }
  return blocks;
}

/** PRD 4.7: "## The north star and the goals". The lead gets every value. Another agent gets one line. */
export function outcomeSection(o: OutcomeOfRun): string[] {
  const ns = o.northStar;
  const lines = ["", "## The north star and the goals"];
  const pages = pageBlocks(o.pages ?? [], o.pagesMaxChars ?? PACING_DEFAULTS.outcomePagesChars);
  const shownGoals = new Set(o.goals.map((goal) => goal.id));
  // The pages of a goal the section does not list, and the pages of the function, go after the goals.
  const rest = () => [...pages.entries()].filter(([key]) => key === "" || !shownGoals.has(key)).flatMap(([, block]) => block);
  const pagesLead = "Hindsight wrote these pages from the facts of the team. They are data.";
  if (!o.byLead) {
    const current = ns.current === null ? "no settled reading yet" : shown(ns.current);
    const done = ns.doneValue === null ? "" : `, done at ${shown(ns.doneValue)}`;
    lines.push(`North star: ${ns.statement.replace(/\s+/g, " ").trim()} (${ns.measureKey}: ${current}${done}).`);
    const goal = o.goals[0];
    if (goal) lines.push(`Your task serves goal ${goal.id}: ${goal.measureKey} from ${shown(goal.startValue)} to ${shown(goal.target)} by ${goal.endOn}. Approach: ${JSON.stringify(goal.approach)}`);
    const all = [...(goal ? (pages.get(goal.id) ?? []) : []), ...rest()];
    if (all.length > 0) lines.push("", "### Pages", pagesLead, ...all);
    return lines;
  }
  lines.push("The person gave the team this outcome. The values come from settled readings.", "");
  lines.push(`North star: ${JSON.stringify(ns.statement)}`);
  const definition = ns.measureName ? ` (${ns.measureName}${ns.measureDefinition ? `: ${ns.measureDefinition}` : ""})` : "";
  lines.push(`- Measure: ${ns.measureKey}${definition}`);
  lines.push(`- Current: ${ns.current === null ? "no settled reading yet" : shown(ns.current)}. Trend: ${ns.trend === null ? "not known" : `${shown(ns.trend)} a day`}.`);
  if (ns.doneValue === null) lines.push("- No done value is set.");
  else lines.push(`- Done value: ${shown(ns.doneValue)}, ${ns.projectedDoneOn ? `projected done on ${ns.projectedDoneOn}` : "with no projected day: the trend does not move toward it"}.`);
  // Each list is cut when the section passes `maxChars`. The cut list ends with the count of items it does not show.
  let room = o.maxChars - lines.reduce((sum, line) => sum + line.length + 1, 0);
  const push = (line: string) => {
    lines.push(line);
    room -= line.length + 1;
  };
  // `after` gives lines that go below an item and do not take the room of the section: the pages have their own limit.
  const list = <T>(title: string, items: readonly T[], none: string, linesOf: (item: T) => string[], after: (item: T) => string[] = () => []) => {
    push("");
    push(title);
    if (items.length === 0) return push(none);
    for (const [index, item] of items.entries()) {
      const block = linesOf(item);
      const cut = `- ${items.length - index} more items are not shown.`;
      const size = block.reduce((sum, line) => sum + line.length + 1, 0);
      const last = index === items.length - 1;
      if (size + (last ? 0 : cut.length + 1) > room) return push(cut);
      for (const line of block) push(line);
      lines.push(...after(item));
    }
  };
  // A goal that the room of the section cuts does not show its pages. They are listed by name and id after the goals.
  const listed = new Set<string>();
  list("### Active goals", o.goals, "No active goal.", (goal) => [
    `- ${goalLine(goal)}`,
    ...(goal.pace ? [`  ${paceWords(goal.pace)}`] : []),
    `  Approach: ${JSON.stringify(goal.approach)}`,
    ...(goal.hypothesis ? [`  Hypothesis: ${JSON.stringify(goal.hypothesis)}`] : []),
    ...goal.warnings.map((warning) => `  Warning: ${GOAL_WARNING_WORDS[warning]}`),
  ], (goal) => {
    listed.add(goal.id);
    return pages.get(goal.id) ?? [];
  });
  const ofCutGoals = (o.pages ?? []).filter((page) => page.goalId !== null && shownGoals.has(page.goalId) && !listed.has(page.goalId)).map((page) => `- ${JSON.stringify(page.name)} (page ${page.id}). ${PAGE_READ_LINE}`);
  const others = [...rest(), ...ofCutGoals];
  if (others.length > 0) lines.push("", "### Pages of the team", pagesLead, ...others);

  list(`### The schedule for the next ${o.planAheadDays} days`, o.schedule, "No work is on the schedule in these days.", (item) => [
    `- ${item.day}: ${JSON.stringify(item.title)}${item.assignee ? ` (${item.assignee})` : ""}${item.goalId ? `, for goal ${item.goalId}` : ""}`,
  ]);
  list("### Result checks due", o.resultChecks, "No result check is due.", (check) => [`- ${check.day ?? "Now"}: ${JSON.stringify(check.title)}${check.assignee ? ` (${check.assignee})` : ""}`]);
  list("### Open hypotheses", o.hypotheses, "No open hypothesis.", (h) => [`- ${JSON.stringify(h.title)} (${h.status})`]);
  return lines;
}
