/**
 * The one gate between a coding tool's output and an operator's sentence.
 *
 * A blocked sentence renders `{detail}` verbatim, so only a short line of prose may pass. Machine output —
 * a JSON error record, a bare failure code, a stack trace, a wall of text — is dropped, and the sentence
 * falls back to plain words (`blockedFallback.detail` in en.json). The raw text is not lost: it stays on the
 * run as `runs.failure_message` and in the run log, which is where an operator who wants it can find it.
 *
 * Structured records are unwrapped first, because the message an operator can act on is usually nested:
 * codex reports a provider rejection as `{"type":"error","status":400,"error":{"message":"…"}}`.
 */

/** Longer than this is not a clause in a sentence; it is a document, and the run log is where documents go. */
const MAX_DETAIL = 200;

/** Where a human message hides in an error record, most specific first. */
const MESSAGE_KEYS = ["message", "error_description", "detail", "error"] as const;

export function operatorDetail(message: string | null | undefined): string | null {
  if (!message) return null;
  return readable(unwrap(message.trim()));
}

/** Pulls the nested human message out of a JSON record; returns the input unchanged when there is no record to read. */
function unwrap(text: string, depth = 0): string {
  if (depth > 3 || !(text.startsWith("{") || text.startsWith("["))) return text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return text;
  }
  const found = pick(parsed);
  return found === null ? text : unwrap(found.trim(), depth + 1);
}

function pick(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  for (const key of MESSAGE_KEYS) {
    const found = pick(record[key]);
    if (found !== null) return found;
  }
  return null;
}

/** One line of prose, or nothing. The trailing stop goes because the sentence in en.json supplies its own. */
function readable(text: string): string | null {
  const line = (text.split(/\r?\n/)[0] ?? "").replace(/\s+/g, " ").trim();
  const clause = line.replace(/[\s.:;!?]+$/u, "");
  if (clause.length === 0 || clause.length > MAX_DETAIL) return null;
  if (!/\s/.test(clause)) return null; // a single token (`adapter_failed`, `ECONNRESET`) is a label, not a sentence
  if (!/\p{L}/u.test(clause)) return null;
  if (/[{}]|":/.test(clause)) return null; // JSON that did not unwrap
  return clause;
}

/** `{ detail }` for a blocked reason's params, or nothing at all so the sentence uses its plain-words fallback. */
export function detailParam(message: string | null | undefined): { detail: string } | Record<string, never> {
  const detail = operatorDetail(message);
  return detail === null ? {} : { detail };
}
