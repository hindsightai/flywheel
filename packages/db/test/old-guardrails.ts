import { STANDARD_GUARDRAILS, type StandardGuardrail } from "@hindsight-os/shared";

/**
 * The guardrails that held an act of the server's GitHub code. That code went on 2026-11-26, and each guardrail went
 * with it. The data migrations 0067 and 0070 wrote them, so the tests of those migrations read them here. `after` is
 * the key of the guardrail that came before it in the list.
 */
const GITHUB_GUARDRAILS = [
  { after: "accept-terms", key: "approve-preview", text: "Ask me to approve the preview of a pull request before it can be merged.", act: "approve_preview" },
  { after: "approve-preview", key: "merge-pull-request", text: "Ask me before a pull request is merged.", act: "merge_pull_request" },
  { after: "merge-pull-request", key: "close-pull-request", text: "Ask me before an agent closes a pull request with no merge.", act: "close_pull_request" },
  { after: "change-testing", key: "choose-repository", text: "Ask me before the lead picks the repository.", act: "choose_repository" },
] as const;

/** A guardrail as an old migration wrote it. Its act can be a label that the type `act_kind` no longer has. */
export type OldGuardrail = Omit<StandardGuardrail, "act"> & { act: string };

/** The standard guardrails as the migrations up to 0115 knew them: the list of today with each GitHub guardrail in its old place. */
export const GUARDRAILS_WITH_GITHUB: readonly OldGuardrail[] = GITHUB_GUARDRAILS.reduce<OldGuardrail[]>(
  (list, { after, ...guardrail }) => {
    const at = list.findIndex((one) => one.key === after) + 1;
    return [...list.slice(0, at), guardrail, ...list.slice(at)];
  },
  [...STANDARD_GUARDRAILS],
);
