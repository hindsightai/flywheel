import { z } from "zod";
import { Id } from "./slug";

/**
 * The kinds of act the server can hold for a rule.
 * Guardrails 1 to 7 each hold one kind. Only a rule from the person holds `hire_agent` and `change_skill`.
 */
export const ACT_KINDS = [
  "send_out_deliverable", // The resolve of a deliverable task.
  "outside_tool_write", // A call to a connector tool with a write side effect.
  "message_many", // A connector tool that sends to more than 10 outside people. Guardrail 1.
  "spend", // A connector tool that spends money. Guardrail 2.
  "delete_outside", // Retired by 0098. A tool that deletes asks first by its permission. Old payloads keep the value.
  "account_change", // A connector tool that changes settings, access or sign-in. Guardrail 4.
  "accept_terms", // Guardrail 5.
  "new_kind_of_act", // The first call of each connector write tool by a team. Only a rule from the person holds it.
  "hire_agent", // A hire by an agent. No guardrail holds it.
  "change_skill", // A new skill or a new version of a skill, by an agent. No guardrail and no catalog entry holds it.
  "approve_preview", // The done that moves a pull request deliverable from its preview into review. Guardrail 7.
  "merge_pull_request", // A merge of a pull request by an agent.
  "accept_plan", // The first plan of a function, before the team hires or runs its routines.
  "cancel_task", // A cancel by an agent of a task it did not create.
  "change_testing", // The lead turns testing of its function on or off.
  "choose_repository", // The lead picks the repository of its function. A function keeps the first one.
  "create_function", // An agent creates a team or a function, or installs a catalog entry.
  "retire_agent", // An agent retires another agent.
  "close_pull_request", // An agent closes a pull request with no merge.
  "change_north_star", // An agent changes the north star of its function.
  "set_goal", // An agent sets a goal for its function.
  "decide_goal", // An agent marks a goal as met, missed or dropped.
  "change_pacing", // An agent changes the pacing settings of its function.
  "schedule_work", // An agent puts work on the schedule of its function.
  "decide_hypothesis", // An agent marks a hypothesis as held, failed or dropped.
  "keep_page", // An agent writes or changes a team page.
] as const;
export const ActKind = z.enum(ACT_KINDS);
export type ActKind = z.infer<typeof ActKind>;

/** What a rule does. `hold` stops an act until a person approves. `allow` lets one tool through without asking. */
export const RULE_EFFECTS = ["hold", "allow"] as const;
export const RuleEffect = z.enum(RULE_EFFECTS);
export type RuleEffect = z.infer<typeof RuleEffect>;

/**
 * The tool an allow rule lets through. A null connection means every connection of the application. A null tool
 * name means every tool of the application. Every Composio tool has the application key `composio`, so only the
 * add form may leave the tool name out, and it says how wide the rule is.
 */
export const RuleTool = z
  .object({ applicationKey: z.string().min(1).max(100), connectionId: Id.nullable(), toolName: z.string().min(1).max(200).nullable() })
  .strict();
export type RuleTool = z.infer<typeof RuleTool>;

/** The settings a rule can carry. Each setting tunes how the server holds the act. */
export const RuleSetting = z
  .object({
    recipientsOver: z.number().int().positive().optional(),
    publishAfterHours: z.number().int().positive().optional(),
    sampleOneIn: z.number().int().gt(1).optional(),
  })
  .strict();
export type RuleSetting = z.infer<typeof RuleSetting>;

/** One guardrail. Every team starts with the standard guardrails, beside its catalog entry's own rules. */
export interface StandardGuardrail {
  readonly key: string;
  readonly text: string;
  readonly act: ActKind;
  readonly setting?: RuleSetting;
  /**
   * Task C2: what the act is, as a verb phrase, for the "Hindsight OS" group of the Tools page. Only a guardrail on an
   * act inside Hindsight OS has one. The guardrails on outside acts stay on the Rules page.
   */
  readonly phrase?: string;
}

/**
 * The guardrails every team starts with. The person can remove any of them.
 *
 * No guardrail asks before the first use of a tool. A connection the person connected is the team's to use. On
 * 2026-11-20 the first-use guardrail asked the person again and again about the tools of connections they had made.
 * A person who wants a tool to ask first sets it to "Ask me first" on the Tools page.
 *
 * No guardrail asks before a delete. On 2026-11-22 each tool got a permission: Allow, Ask me first or Off. A tool
 * that deletes, spends or publishes asks first by default. Migration 0098 dropped each delete guardrail.
 */
export const STANDARD_GUARDRAILS: readonly StandardGuardrail[] = [
  {
    key: "message-many",
    text: "Ask me before you message more than 10 people outside the organization, or a customer list.",
    act: "message_many",
    setting: { recipientsOver: 10 },
  },
  { key: "spend", text: "Ask me before you spend money or start a paid plan.", act: "spend" },
  { key: "account-change", text: "Ask me before you change an account's settings, access or sign-in.", act: "account_change" },
  { key: "accept-terms", text: "Ask me before you accept terms or sign an agreement.", act: "accept_terms" },
  { key: "approve-preview", text: "Ask me to approve the preview of a pull request before it can be merged.", act: "approve_preview", phrase: "approve the preview of a pull request" },
  { key: "merge-pull-request", text: "Ask me before a pull request is merged.", act: "merge_pull_request", phrase: "merge a pull request" },
  { key: "close-pull-request", text: "Ask me before an agent closes a pull request with no merge.", act: "close_pull_request", phrase: "close a pull request with no merge" },
  { key: "accept-plan", text: "Ask me before the team's plan is accepted.", act: "accept_plan", phrase: "accept the team's plan" },
  { key: "cancel-task", text: "Ask me before an agent cancels a task it did not create.", act: "cancel_task", phrase: "cancel a task it did not create" },
  { key: "change-testing", text: "Ask me before the lead turns testing on or off.", act: "change_testing", phrase: "turn testing on or off" },
  { key: "choose-repository", text: "Ask me before the lead picks the repository.", act: "choose_repository", phrase: "pick the repository" },
  { key: "retire-agent", text: "Ask me before an agent retires another agent.", act: "retire_agent", phrase: "retire another agent" },
  { key: "change-pacing", text: "Ask me before the lead changes how often the team plans and reviews.", act: "change_pacing", phrase: "change how often the team plans and reviews" },
  { key: "change-north-star", text: "Ask me before the lead changes the north star.", act: "change_north_star", phrase: "change the north star" },
  { key: "set-goal", text: "Ask me before the lead sets or changes a goal.", act: "set_goal", phrase: "set or change a goal" },
] as const;

/**
 * Part C5b: the guardrails every organization starts with, once. Each one is a rule with no business function, so
 * it holds in every team. The first install writes them. The person can remove any of them.
 */
export const ORGANIZATION_GUARDRAILS: readonly StandardGuardrail[] = [
  { key: "create-function", text: "Ask me before an agent creates a team, a function or installs a catalog entry.", act: "create_function" },
] as const;

/**
 * Part C5b: the act kinds Hindsight OS holds itself. A rule with one of these acts stops the act at the server until a
 * person approves. The agents check a rule with any other act, or with no act. `createHoldNow` in the server reads each
 * of these acts again when a rule changes, and a test keeps the two lists the same.
 */
export const SERVER_HELD_ACTS: readonly ActKind[] = [
  "send_out_deliverable",
  "approve_preview",
  "delete_outside",
  "new_kind_of_act",
  "hire_agent",
  "change_skill",
  "merge_pull_request",
  "close_pull_request",
  "accept_plan",
  "cancel_task",
  "change_testing",
  "choose_repository",
  "retire_agent",
  "create_function",
  "change_pacing",
  "change_north_star",
  "decide_hypothesis",
  "set_goal",
  "decide_goal",
  "schedule_work",
  "keep_page",
] as const;

/**
 * Task C2: the standard guardrails on acts inside Hindsight OS, in guardrail order. Each one is a row of the
 * "Hindsight OS" group on a team's Tools page. Ask me first means the team's guardrail is active. Allow means the
 * person removed it. The guardrails on outside acts stay on the Rules page.
 */
export const HINDSIGHT_OS_GUARDRAILS: ReadonlyArray<StandardGuardrail & { readonly phrase: string }> = STANDARD_GUARDRAILS.filter(
  (guardrail): guardrail is StandardGuardrail & { readonly phrase: string } => SERVER_HELD_ACTS.includes(guardrail.act) && guardrail.phrase !== undefined,
);
