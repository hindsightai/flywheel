/**
 * The model a hire runs.
 *
 * The person's pick wins. Else the role's model, when the harness lists it. Else nothing, and the CLI's own
 * default applies. A harness that lists no models keeps the role's name: there is nothing to check it against.
 *
 * This exists because a pick under Codex kept the role's `sonnet` and every run failed at setup, and no screen
 * a person uses said so.
 */
export function modelForHire(input: { picked: string | null | undefined; role: string; known: readonly string[] }): string | null {
  if (input.picked) return input.picked;
  if (!input.role) return null;
  if (input.known.length === 0) return input.role;
  return input.known.includes(input.role) ? input.role : null;
}
