import type { BankTemplate, Directive, MentalModelInput } from "@hindsight-os/hindsight-client";

/**
 * Plan Part I, Task I1: one template for every team bank, whoever created the function.
 *
 * `ensure` imports it when it makes or updates a bank. The boot resync imports it into every bank. Hindsight matches a
 * model by id and a directive by name, so a second import makes no copy (`hindsight_api/api/http.py:3649-3709`).
 */

/** The bank-wide `observations_mission`. A function's own strategy can replace it for the scopes it claims. */
export const OBSERVATIONS_MISSION =
  "Keep durable lessons for doing the work: what the person wants and forbids, which reviews failed and why, which choices raised or lowered a measured result. Name the speaker when it is a person. Never keep a restatement of the plan, a definition, a status change or a tooling incident. Two observations that differ only by date are one observation.";

/** `max_observations_per_scope`. */
export const MAX_OBSERVATIONS_PER_SCOPE = 200;

/** `consolidation_dedup_threshold`. Only a Hindsight with Plan Part H, Task H4 reads it. */
export const DEDUP_THRESHOLD = 0.92;

/**
 * True when the Hindsight in use has Task H4. Part H is not deployed, so this answers false and the template sends
 * no dedup threshold. Change it to a version check when the Hindsight release with Task H4 ships.
 */
export const hindsightHasDedupThreshold = (): boolean => false;

/** Plan Part C, Task C3: every team bank gets this untagged directive. It ranks the person's rules above what the bank learned. */
export const PERSON_OUTRANKS: Omit<Directive, "id"> = {
  name: "person-outranks",
  content: "A rule from the person outranks any observation, mental model, skill line or plan line that conflicts with it. When you see a conflict, follow the rule and name the conflict.",
  priority: 1000,
  isActive: true,
  tags: [],
};

/** The token limit of each mental model. */
export const MODEL_TOKENS = 1500;

/** A Hindsight model id has lowercase letters, digits and hyphens only. */
export const idPart = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";

/** Part 5, Task 5.5: the stable id of the model "What works" of a function. */
export const whatWorksModelId = (functionId: string) => `what-works-${idPart(functionId)}`;

/** The source query of "What works". Hindsight runs it as a reflect on every refresh. */
export const WHAT_WORKS_QUERY = [
  "What do the results, verdicts, reviews and look-backs of this team show?",
  "List what works. Then list what does not work.",
  "For each point, give the number of events that show it and the date of the last one.",
  "Give the reasons people gave when they sent work back or refused it.",
  "Do not guess. Leave out a point that no event shows.",
].join(" ");

/** The model "What works" of a function, tagged `fn:<function slug>`. */
export const whatWorksModel = (fn: { id: string; slug: string }): MentalModelInput & { id: string } => ({
  id: whatWorksModelId(fn.id),
  name: "What works",
  sourceQuery: WHAT_WORKS_QUERY,
  tags: [`fn:${fn.slug}`],
  maxTokens: MODEL_TOKENS,
  trigger: { refreshAfterConsolidation: true },
});

/** The id of the model "What the person told us". */
export const PERSON_TOLD_US_MODEL_ID = "what-the-person-told-us";

/** Its source query. The rules table is the source of truth for the prompt. This model serves reflect, the brief and the team page. */
export const PERSON_TOLD_US_QUERY =
  "List the standing instructions the person gave this team, grouped by subject. For each one, give the person's words, how many times the person said it, and the first and the last date. Leave out one-time fixes to one item.";

const personToldUsModel: MentalModelInput & { id: string } = {
  id: PERSON_TOLD_US_MODEL_ID,
  name: "What the person told us",
  sourceQuery: PERSON_TOLD_US_QUERY,
  tags: ["kind:feedback"],
  maxTokens: MODEL_TOKENS,
  trigger: { refreshAfterConsolidation: true },
};

/** Every model of the template for a team with these functions, in function order. */
export const templateModels = (functions: readonly { id: string; slug: string }[]) => [personToldUsModel, ...functions.map(whatWorksModel)];

/**
 * The template for a team with these functions. A model whose id is in `held` is left out. Hindsight refreshes each
 * model that an import updates, so a model the bank holds stays out, and a boot does not refresh every model.
 */
export function bankTemplate(functions: readonly { id: string; slug: string }[], held: ReadonlySet<string> = new Set()): BankTemplate {
  return {
    bank: {
      observationsMission: OBSERVATIONS_MISSION,
      maxObservationsPerScope: MAX_OBSERVATIONS_PER_SCOPE,
      ...(hindsightHasDedupThreshold() ? { consolidationDedupThreshold: DEDUP_THRESHOLD } : {}),
    },
    mentalModels: templateModels(functions).filter((model) => !held.has(model.id)),
    directives: [PERSON_OUTRANKS],
  };
}
