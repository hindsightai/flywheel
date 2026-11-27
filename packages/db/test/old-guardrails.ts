/** A guardrail as an old data migration wrote it. Its act can be a label that the type `act_kind` no longer has. */
export interface OldGuardrail {
  key: string;
  text: string;
  act: string;
  setting?: { recipientsOver?: number };
}

/**
 * The standard guardrails as the migrations up to 0115 knew them. The list is written out, and it reads nothing from
 * the list of today. So a change to a guardrail of today does not change what the tests of an old migration expect.
 *
 * Migration 0116 removed the 4 guardrails of the server's GitHub code: approve-preview, merge-pull-request,
 * close-pull-request and choose-repository.
 */
export const GUARDRAILS_AT_0115: readonly OldGuardrail[] = [
  { key: "message-many", text: "Ask me before you message more than 10 people outside the organization, or a customer list.", act: "message_many", setting: { recipientsOver: 10 } },
  { key: "spend", text: "Ask me before you spend money or start a paid plan.", act: "spend" },
  { key: "account-change", text: "Ask me before you change an account's settings, access or sign-in.", act: "account_change" },
  { key: "accept-terms", text: "Ask me before you accept terms or sign an agreement.", act: "accept_terms" },
  { key: "approve-preview", text: "Ask me to approve the preview of a pull request before it can be merged.", act: "approve_preview" },
  { key: "merge-pull-request", text: "Ask me before a pull request is merged.", act: "merge_pull_request" },
  { key: "close-pull-request", text: "Ask me before an agent closes a pull request with no merge.", act: "close_pull_request" },
  { key: "accept-plan", text: "Ask me before the team's plan is accepted.", act: "accept_plan" },
  { key: "cancel-task", text: "Ask me before an agent cancels a task it did not create.", act: "cancel_task" },
  { key: "change-testing", text: "Ask me before the lead turns testing on or off.", act: "change_testing" },
  { key: "choose-repository", text: "Ask me before the lead picks the repository.", act: "choose_repository" },
  { key: "retire-agent", text: "Ask me before an agent retires another agent.", act: "retire_agent" },
  { key: "change-pacing", text: "Ask me before the lead changes how often the team plans and reviews.", act: "change_pacing" },
  { key: "change-north-star", text: "Ask me before the lead changes the north star.", act: "change_north_star" },
  { key: "set-goal", text: "Ask me before the lead sets or changes a goal.", act: "set_goal" },
];
