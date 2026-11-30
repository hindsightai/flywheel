import { GOAL_WARNING_WORDS } from "@hindsight-os/shared";
import { numberWords, paceWords } from "../../services/pace";
import { hasText, oneLine, safeBody } from "./safe-text";
import type { OutcomeGoal, OutcomeOfRun, PromptInput } from "./types";

const shown = numberWords;

const goalLine = (goal: OutcomeGoal): string => `Goal ${goal.id}: ${goal.measureKey} from ${shown(goal.startValue)} to ${shown(goal.target)} by ${goal.endOn}.`;

/**
 * "## The north star and the goals", after the Plan. A run with no task shows it too. Each agent gets the statement,
 * the body and the value of each measure. The lead also gets each trend, the goals, the schedule and the hypotheses.
 * The lead wrote the body and the boss confirmed it, or the boss wrote it, so it is not quoted.
 */
export const outcomeSection = (input: PromptInput): string[] => (input.outcome ? outcomeLines(input.outcome) : []);

const currentWords = (current: number | null): string => (current === null ? "no settled reading yet" : shown(current));

function outcomeLines(o: OutcomeOfRun): string[] {
  const ns = o.northStar;
  const lines = ["", "## The north star and the goals"];
  const body = ns.body && hasText(ns.body) ? ["", safeBody(ns.body, { keepTitle: true })] : [];
  if (!o.byLead) {
    const done = ns.doneValue === null ? "" : `, done at ${shown(ns.doneValue)}`;
    lines.push(`North star: ${oneLine(ns.statement)} (${ns.measures.map((measure) => `${measure.key}: ${currentWords(measure.current)}`).join("; ")}${done}).`, ...body);
    const goal = o.goals[0];
    if (goal) lines.push(...(body.length > 0 ? [""] : []), `Your task serves goal ${goal.id}: ${goal.measureKey} from ${shown(goal.startValue)} to ${shown(goal.target)} by ${goal.endOn}. Approach: ${JSON.stringify(goal.approach)}`);
    return lines;
  }
  lines.push("The boss gave the team this outcome. The values come from settled readings.", "");
  lines.push(`North star: ${JSON.stringify(ns.statement)}`, ...body, ...(body.length > 0 ? [""] : []));
  for (const measure of ns.measures) {
    const definition = measure.name ? ` (${measure.name}${measure.definition ? `: ${measure.definition}` : ""})` : "";
    lines.push(`- Measure: ${measure.key}${definition}. Current: ${currentWords(measure.current)}. Trend: ${measure.trend === null ? "not known" : `${shown(measure.trend)} a day`}.`);
  }
  if (ns.doneValue === null) lines.push("- No done value is set.");
  else lines.push(`- Done value: ${shown(ns.doneValue)}, ${ns.projectedDoneOn ? `projected done on ${ns.projectedDoneOn}` : "with no projected day: the trend does not move toward it"}.`);
  // Each list is cut when the section passes `maxChars`. The cut list ends with the count of items it does not show.
  let room = o.maxChars - lines.reduce((sum, line) => sum + line.length + 1, 0);
  const push = (line: string) => {
    lines.push(line);
    room -= line.length + 1;
  };
  const list = <T>(title: string, items: readonly T[], none: string, linesOf: (item: T) => string[]) => {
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
    }
  };
  list("### Active goals", o.goals, "No active goal.", (goal) => [
    `- ${goalLine(goal)}`,
    ...(goal.pace ? [`  ${paceWords(goal.pace)}`] : []),
    `  Approach: ${JSON.stringify(goal.approach)}`,
    ...(goal.hypothesis ? [`  Hypothesis: ${JSON.stringify(goal.hypothesis)}`] : []),
    ...goal.warnings.map((warning) => `  Warning: ${GOAL_WARNING_WORDS[warning]}`),
  ]);

  list(`### The schedule for the next ${o.planAheadDays} days`, o.schedule, "No work is on the schedule in these days.", (item) => [
    `- ${item.day}: ${JSON.stringify(item.title)}${item.assignee ? ` (${item.assignee})` : ""}${item.goalId ? `, for goal ${item.goalId}` : ""}`,
  ]);
  list("### Result checks due", o.resultChecks, "No result check is due.", (check) => [`- ${check.day ?? "Now"}: ${JSON.stringify(check.title)}${check.assignee ? ` (${check.assignee})` : ""}`]);
  list("### Open hypotheses", o.hypotheses, "No open hypothesis.", (h) => [`- ${JSON.stringify(h.title)} (${h.status})`]);
  return lines;
}
