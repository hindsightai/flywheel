import { closeSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** One page that a web search returned or that the agent opened. */
export interface WebPage {
  title: string | null;
  url: string;
  snippet: string | null;
}

/** Where codex keeps its sessions: `$CODEX_HOME`, else `~/.codex`. The run's own environment decides first. */
export function codexHomeOf(env: Record<string, string | undefined>): string {
  return env.CODEX_HOME || process.env.CODEX_HOME || join(homedir(), ".codex");
}

const SNIPPET_LIMIT = 300;

/** Codex 0.166.0 fills `snippet` with the page's line count. That is no text of the page, so it is dropped. */
const LINE_COUNT = /^Total lines: \d+$/;

/** The pages in a `results` list, from the stream or the rollout file. */
export function webPagesOf(results: unknown): WebPage[] {
  if (!Array.isArray(results)) return [];
  const pages: WebPage[] = [];
  for (const raw of results) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as { url?: unknown; title?: unknown; snippet?: unknown };
    if (typeof r.url !== "string" || !r.url) continue;
    const snippet = typeof r.snippet === "string" && r.snippet && !LINE_COUNT.test(r.snippet) ? r.snippet.slice(0, SNIPPET_LIMIT) : null;
    pages.push({ title: typeof r.title === "string" && r.title ? r.title : null, url: r.url, snippet });
  }
  return pages;
}

/** The rollout file of one thread: `sessions/YYYY/MM/DD/rollout-<time>-<thread id>.jsonl`. The newest day first. */
function findRollout(sessionsDir: string, threadId: string): string | null {
  const suffix = `-${threadId}.jsonl`;
  const childrenOf = (dir: string): string[] => {
    try {
      return readdirSync(dir).sort().reverse();
    } catch {
      return [];
    }
  };
  for (const year of childrenOf(sessionsDir)) {
    for (const month of childrenOf(join(sessionsDir, year))) {
      for (const day of childrenOf(join(sessionsDir, year, month))) {
        const dir = join(sessionsDir, year, month, day);
        const hit = childrenOf(dir).find((name) => name.endsWith(suffix));
        if (hit) return join(dir, hit);
      }
    }
  }
  return null;
}

/**
 * The pages behind each web search of a run.
 *
 * An early build of codex 0.166.0 gave a `web_search` item in `codex exec --json` with no results, and wrote the
 * results to the rollout file as a `web_search_end` event. Its `call_id` is the `id` of the item in the stream. The
 * build of run six writes an `event_msg` `item_completed` record instead, with `item.kind: "web.search"`, the same
 * `id` and `results`. The reader takes both. The parser asks only when the stream item has no results. The reader reads only the bytes that were added since its last call, so a long thread is read once.
 *
 * A file that is missing or unreadable gives no pages. The run goes on, and the search keeps its query.
 */
export function createRolloutReader(codexHome: string) {
  const sessionsDir = join(codexHome, "sessions");
  let path: string | null = null;
  let threadOfPath: string | null = null;
  let offset = 0;
  let tail = "";
  const found = new Map<string, WebPage[]>();

  function readNew(): void {
    if (!path) return;
    let fd: number | null = null;
    try {
      const size = statSync(path).size;
      if (size <= offset) return;
      fd = openSync(path, "r");
      const buffer = Buffer.alloc(size - offset);
      readSync(fd, buffer, 0, buffer.length, offset);
      offset = size;
      const lines = (tail + buffer.toString("utf8")).split("\n");
      tail = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.includes('"web_search_end"') && !line.includes('"web.search"')) continue;
        try {
          const record = JSON.parse(line) as { payload?: { type?: unknown; call_id?: unknown; results?: unknown; item?: { kind?: unknown; id?: unknown; results?: unknown } } };
          const payload = record.payload;
          if (payload?.type === "web_search_end" && typeof payload.call_id === "string") found.set(payload.call_id, webPagesOf(payload.results));
          const item = payload?.item;
          if (payload?.type === "item_completed" && item?.kind === "web.search" && typeof item.id === "string") found.set(item.id, webPagesOf(item.results));
        } catch {
          // A line that does not parse holds no pages.
        }
      }
    } catch {
      // The file went away or cannot be read. The search keeps its query.
    } finally {
      if (fd !== null) closeSync(fd);
    }
  }

  return {
    /** The pages of one search, or null when the rollout does not hold them yet. */
    pagesOf(threadId: string, callId: string): WebPage[] | null {
      if (threadOfPath !== threadId) {
        threadOfPath = threadId;
        path = null;
        offset = 0;
        tail = "";
        found.clear();
      }
      path ??= findRollout(sessionsDir, threadId);
      if (!found.has(callId)) readNew();
      return found.get(callId) ?? null;
    },
  };
}
