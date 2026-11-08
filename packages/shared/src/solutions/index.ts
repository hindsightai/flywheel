import { suggestedTeamSize, type Solution, type SolutionSummary } from "../api/solutions";
import { findKind } from "../connectors/kinds";
import { ANSWER_SUPPORT_TICKETS } from "./answer-support-tickets";
import { AUTOMATE_SEO_STRATEGY } from "./automate-seo-strategy";
import { BOOK_QUALIFIED_MEETINGS } from "./book-qualified-meetings";
import { DISTRIBUTE_CONTENT_ON_SOCIAL } from "./distribute-content-on-social";
import { GET_RECOMMENDED_IN_AI_TOOLS } from "./get-recommended-in-ai-tools";
import { KEEP_DOCUMENTATION_UP_TO_DATE } from "./keep-documentation-up-to-date";
import { LOOK_FOR_INVESTMENT_OPPORTUNITIES } from "./look-for-investment-opportunities";
import { ONBOARD_NEW_EMPLOYEES } from "./onboard-new-employees";
import { ORDER_TO_CASH } from "./order-to-cash";
import { PROCESS_VENDOR_INVOICES } from "./process-vendor-invoices";
import { PUBLISH_LONG_FORM_CONTENT } from "./publish-long-form-content";
import { RUN_A_YOUTUBE_CHANNEL } from "./run-a-youtube-channel";
import { RUN_SOCIAL_MEDIA } from "./run-social-media";
import { SCREEN_AND_SCHEDULE_JOB_APPLICANTS } from "./screen-and-schedule-job-applicants";
import { START_FROM_NOTHING } from "./start-from-nothing";
import { TURN_VISITORS_INTO_CUSTOMERS } from "./turn-visitors-into-customers";
import { WATCH_COMPETITORS } from "./watch-competitors";
import { WRITE_AND_SEND_THE_NEWSLETTER } from "./write-and-send-the-newsletter";

export { connectionWorkTitle, isSkippedResolution, SKIPPED, skippedResolution } from "./connection-work";

export {
  ANSWER_SUPPORT_TICKETS,
  AUTOMATE_SEO_STRATEGY,
  BOOK_QUALIFIED_MEETINGS,
  DISTRIBUTE_CONTENT_ON_SOCIAL,
  GET_RECOMMENDED_IN_AI_TOOLS,
  KEEP_DOCUMENTATION_UP_TO_DATE,
  LOOK_FOR_INVESTMENT_OPPORTUNITIES,
  ONBOARD_NEW_EMPLOYEES,
  ORDER_TO_CASH,
  PROCESS_VENDOR_INVOICES,
  PUBLISH_LONG_FORM_CONTENT,
  RUN_A_YOUTUBE_CHANNEL,
  RUN_SOCIAL_MEDIA,
  SCREEN_AND_SCHEDULE_JOB_APPLICANTS,
  START_FROM_NOTHING,
  TURN_VISITORS_INTO_CUSTOMERS,
  WATCH_COMPETITORS,
  WRITE_AND_SEND_THE_NEWSLETTER,
};

/**
 * The catalog: every solution a person can pick, by key.
 *
 * Typed constants and not a table. Authoring and storage are later work, and instantiation reads this.
 *
 * Eighteen entries, in the order the catalog screen shows them: the two the earlier phases wrote, then the
 * twelve P6.1 added, "Get recommended in AI tools", "Publish long-form content" and "Distribute content on
 * social", grouped by category, then "Build your own" last, as the catalog mock draws it. One organization can
 * run several of them side by side in one rail.
 *
 * They do not behave alike. Eleven publish something a person watches before it goes out. Six run one work item
 * at a time until somebody outside the organization is answered. One runs tests with two arms and a window, which
 * is the first function of that shape the product has.
 */
export const SOLUTIONS: Record<string, Solution> = {
  [RUN_A_YOUTUBE_CHANNEL.key]: RUN_A_YOUTUBE_CHANNEL,
  [AUTOMATE_SEO_STRATEGY.key]: AUTOMATE_SEO_STRATEGY,
  [GET_RECOMMENDED_IN_AI_TOOLS.key]: GET_RECOMMENDED_IN_AI_TOOLS,
  [PUBLISH_LONG_FORM_CONTENT.key]: PUBLISH_LONG_FORM_CONTENT,
  [DISTRIBUTE_CONTENT_ON_SOCIAL.key]: DISTRIBUTE_CONTENT_ON_SOCIAL,
  [TURN_VISITORS_INTO_CUSTOMERS.key]: TURN_VISITORS_INTO_CUSTOMERS,
  [BOOK_QUALIFIED_MEETINGS.key]: BOOK_QUALIFIED_MEETINGS,
  [RUN_SOCIAL_MEDIA.key]: RUN_SOCIAL_MEDIA,
  [WRITE_AND_SEND_THE_NEWSLETTER.key]: WRITE_AND_SEND_THE_NEWSLETTER,
  [ANSWER_SUPPORT_TICKETS.key]: ANSWER_SUPPORT_TICKETS,
  [KEEP_DOCUMENTATION_UP_TO_DATE.key]: KEEP_DOCUMENTATION_UP_TO_DATE,
  [PROCESS_VENDOR_INVOICES.key]: PROCESS_VENDOR_INVOICES,
  [ORDER_TO_CASH.key]: ORDER_TO_CASH,
  [SCREEN_AND_SCHEDULE_JOB_APPLICANTS.key]: SCREEN_AND_SCHEDULE_JOB_APPLICANTS,
  [ONBOARD_NEW_EMPLOYEES.key]: ONBOARD_NEW_EMPLOYEES,
  [WATCH_COMPETITORS.key]: WATCH_COMPETITORS,
  [LOOK_FOR_INVESTMENT_OPPORTUNITIES.key]: LOOK_FOR_INVESTMENT_OPPORTUNITIES,
  [START_FROM_NOTHING.key]: START_FROM_NOTHING,
};

/**
 * The entries the catalog shows first, larger, in this order.
 *
 * The five entries PRODUCT.md names as shipped. The catalog screen reads this list and nothing else to pick them.
 */
export const FEATURED_SOLUTION_KEYS: readonly string[] = [
  RUN_A_YOUTUBE_CHANNEL.key,
  AUTOMATE_SEO_STRATEGY.key,
  TURN_VISITORS_INTO_CUSTOMERS.key,
  WATCH_COMPETITORS.key,
  LOOK_FOR_INVESTMENT_OPPORTUNITIES.key,
];

/** The solution with that key, or null. The route answers 404 rather than guessing. */
export function findSolution(key: string): Solution | null {
  return SOLUTIONS[key] ?? null;
}

/** What the catalog screen reads: enough per entry to choose one. */
export function solutionSummary(solution: Solution): SolutionSummary {
  return {
    key: solution.key,
    name: solution.identity.name,
    oneLine: solution.identity.oneLine,
    category: solution.identity.category,
    behavesLike: solution.behavesLike,
    // Task 9.4: the team the draft plan suggests. The install hires only the lead; the lead hires the rest.
    roleCount: suggestedTeamSize(solution),
    routineCount: solution.routines.length,
    measures: solution.reports.map((report) => report.name),
    tools: toolsOfSolution(solution),
  };
}

const LEVEL_ORDER = { required: 0, recommended: 1, suggested: 2 } as const;
const TOOLS_SHOWN = 5;

/**
 * Tools of the kinds the entry connects to, so a card shows that any tool of the kind works.
 *
 * The first needed kind gives up to three, because it names the work. The other kinds then take turns. A slot's
 * suggested tool leads its kind. A website slot is where the work comes from, so a card shows none of its tools.
 */
export function toolsOfSolution(solution: Solution): string[] {
  const slots = [...solution.startingWork.connections].filter((slot) => slot.kind !== "website").sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  const queues = slots.map((slot) => {
    const tools = (findKind(slot.kind)?.tools ?? []).map((entry) => entry.identity);
    return slot.suggested ? [slot.suggested, ...tools.filter((identity) => identity !== slot.suggested)] : tools;
  });
  const picked: string[] = [];
  const take = (identity: string | undefined) => {
    if (identity && !picked.includes(identity) && picked.length < TOOLS_SHOWN) picked.push(identity);
  };
  (queues[0] ?? []).slice(0, 3).forEach(take);
  for (let round = 0; picked.length < TOOLS_SHOWN && queues.some((queue) => queue.length > round); round++) {
    for (const queue of queues.slice(1)) take(queue[round]);
    take(queues[0]?.[round + 3]);
  }
  return picked;
}

/**
 * Entries the catalog list leaves out. They stay in SOLUTIONS, so a team built from one still finds its entry.
 *
 * "Distribute content on social" says the same as "Run social media", so the catalog shows one social card.
 */
export const HIDDEN_SOLUTION_KEYS: readonly string[] = [DISTRIBUTE_CONTENT_ON_SOCIAL.key];

export function solutionSummaries(): SolutionSummary[] {
  return Object.values(SOLUTIONS)
    .filter((solution) => !HIDDEN_SOLUTION_KEYS.includes(solution.key))
    .map(solutionSummary);
}
