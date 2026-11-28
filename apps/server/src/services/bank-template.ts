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

/** The token limit of the mental model. */
const MODEL_TOKENS = 1500;

/** The id of the model "What the person told us". */
export const PERSON_TOLD_US_MODEL_ID = "what-the-person-told-us";

/** Its source query. The rules table is the source of truth for the prompt. This model serves reflect. */
export const PERSON_TOLD_US_QUERY =
  "List the standing instructions the person gave this team, grouped by subject. For each one, give the person's words, how many times the person said it, and the first and the last date. Leave out one-time fixes to one item.";

const personToldUsModel: MentalModelInput = {
  id: PERSON_TOLD_US_MODEL_ID,
  name: "What the person told us",
  sourceQuery: PERSON_TOLD_US_QUERY,
  tags: ["kind:feedback"],
  maxTokens: MODEL_TOKENS,
  trigger: { refreshAfterConsolidation: true },
};

/**
 * The template of a team bank. With `heldModel`, the model is left out. Hindsight refreshes each model that an import
 * updates, so a model the bank holds stays out, and a boot does not refresh it.
 */
export function bankTemplate(heldModel = false): BankTemplate {
  return {
    bank: {
      observationsMission: OBSERVATIONS_MISSION,
      maxObservationsPerScope: MAX_OBSERVATIONS_PER_SCOPE,
      ...(hindsightHasDedupThreshold() ? { consolidationDedupThreshold: DEDUP_THRESHOLD } : {}),
    },
    mentalModels: heldModel ? [] : [personToldUsModel],
    directives: [PERSON_OUTRANKS],
  };
}
