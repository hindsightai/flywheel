/**
 * Run six, fault 5: a harness takes the charter only at the start of a session. The Writer changed its charter, and
 * its next run resumed a session from before the change, so the new section never reached it.
 *
 * The choice: a resume carries the whole charter in its message when the charter changed since the session last
 * saw it. A new session would lose what the agent already did on the task. The resume keeps that and adds the new
 * charter, and the words say the new charter replaces the old one. The mission, the rules and what the team learned
 * are in every message already, so only the charter needs this.
 */
export const CHARTER_CHANGED = [
  "## Your charter changed",
  "Your charter changed after this session began. The charter below replaces the one at the start of this session. Follow it.",
].join("\n");

/** The message of a resumed session: the changed charter first, then the message. */
export function withChangedCharter(systemPrompt: string | null, prompt: string): string {
  return systemPrompt ? `${CHARTER_CHANGED}\n\n${systemPrompt}\n\n${prompt}` : prompt;
}
