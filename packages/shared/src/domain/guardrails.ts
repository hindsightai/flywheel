import { z } from "zod";
import { Id } from "./slug";

/**
 * The kinds of act the server can hold for a rule.
 * Guardrails 1 to 6 each hold one kind. Only a rule from the person holds `hire_agent` and `change_skill`.
 */
export const ACT_KINDS = [
  "send_out_deliverable", // The resolve of a deliverable task.
  "outside_tool_write", // A call to a connector tool with a write side effect.
  "message_many", // A connector tool that sends to more than 10 outside people. Guardrail 1.
  "spend", // A connector tool that spends money. Guardrail 2.
  "delete_outside", // A connector tool with riskLevel "destructive". Guardrail 3.
  "account_change", // A connector tool that changes settings, access or sign-in. Guardrail 4.
  "accept_terms", // Guardrail 5.
  "new_kind_of_act", // The first call of each connector write tool by a team. Guardrail 6.
  "hire_agent", // A hire by an agent. No guardrail holds it.
  "change_skill", // A new skill or a new version of a skill, by an agent. No guardrail and no catalog entry holds it.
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

/** One guardrail. Every team starts with the six, beside its catalog entry's own rules. */
export interface StandardGuardrail {
  readonly key: string;
  readonly text: string;
  readonly act: ActKind;
  readonly setting?: RuleSetting;
}

/** The six guardrails every team starts with. The person can remove any of them. */
export const STANDARD_GUARDRAILS: readonly StandardGuardrail[] = [
  {
    key: "message-many",
    text: "Ask me before you message more than 10 people outside the organization, or a customer list.",
    act: "message_many",
    setting: { recipientsOver: 10 },
  },
  { key: "spend", text: "Ask me before you spend money or start a paid plan.", act: "spend" },
  { key: "delete-outside", text: "Ask me before you delete or overwrite anything outside Hindsight OS.", act: "delete_outside" },
  { key: "account-change", text: "Ask me before you change an account's settings, access or sign-in.", act: "account_change" },
  { key: "accept-terms", text: "Ask me before you accept terms or sign an agreement.", act: "accept_terms" },
  { key: "new-kind-of-act", text: "Ask me the first time the team does a new kind of outside act.", act: "new_kind_of_act" },
] as const;
