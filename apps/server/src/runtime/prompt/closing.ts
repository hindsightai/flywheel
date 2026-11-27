import { WRITING_STYLE_INSTRUCTION } from "@hindsight-os/shared";

/** The last lines of the prompt: the assignment line and the writing rule. */
export function closingLines(): string[] {
  /*
   * The writing rule goes in the task prompt as well as the system prompt. The adapters skip the system prompt on a
   * resumed session, because the session already holds it. So the rule reached the agent on its first run and never
   * again, and the voice drifted back over a conversation. The task prompt is sent on every run, so the rule is here
   * too. It is last because the newest text has the most weight.
   */
  return ["", "Use this task context as the current assignment.", "", WRITING_STYLE_INSTRUCTION];
}
