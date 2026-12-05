"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RunEvent, RunEventList } from "@hindsight-os/shared";
import { apiFetch, API_PREFIX } from "./api/client";
import { whilePageVisible } from "./live/while-visible";
import { queryKeys } from "./api/keys";

const POLL_MS = 3000;
/** The live surfaces show the last few frames; the transcript reloads the stored events once the run ends, so holding more than this buys nothing. */
const MAX_EVENTS = 200;
const KINDS = ["status", "system", "assistant", "tool_use", "tool_result", "stderr", "usage", "adapter", "watchdog", "effect", "comment_delivered"] as const;

export interface RunStreamState {
  events: RunEvent[];
  transport: "sse" | "polling" | "idle";
}

/**
 * Live events for one run. SSE through the same-origin /api path when the browser has EventSource (the Next rewrite
 * proxies the stream); otherwise, and whenever the stream errors, a 3 s poll of the events route from the last seq.
 * One transport at a time: the poll starts when the stream errors and stops again when it reopens.
 * Status frames invalidate the company queries so the task, the thread, and the run list refresh on their own.
 */
export function useRunStream(companyId: string, runId: string | null, options: { active: boolean }): RunStreamState {
  const queryClient = useQueryClient();
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [transport, setTransport] = useState<RunStreamState["transport"]>("idle");
  const after = useRef(0);
  const seen = useRef<Set<number>>(new Set());

  useEffect(() => {
    setEvents([]);
    after.current = 0;
    seen.current = new Set();
    setTransport("idle");
    if (!runId || !options.active) return;
    return whilePageVisible(() => {
      let disposed = false;
      let polling = false;
      let source: EventSource | null = null;
      let pollTimer: ReturnType<typeof setTimeout> | null = null;

      const absorb = (incoming: RunEvent[]) => {
        if (disposed || incoming.length === 0) return;
        // The seen set lives across calls: rebuilding it per frame made a long run quadratic.
        const fresh = incoming.filter((e) => {
          if (e.seq === 0) return true;
          if (seen.current.has(e.seq)) return false;
          seen.current.add(e.seq);
          return true;
        });
        if (fresh.length) setEvents((prev) => (prev.length + fresh.length > MAX_EVENTS ? [...prev, ...fresh].slice(-MAX_EVENTS) : [...prev, ...fresh]));
        for (const e of incoming) {
          if (e.seq > after.current) after.current = e.seq;
          if (e.kind === "status" || e.kind === "effect" || e.kind === "comment_delivered") void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
        }
      };

      const poll = async () => {
        if (disposed || !polling) return;
        try {
          const page = await apiFetch(`/companies/${companyId}/runs/${runId}/events?after=${after.current}&limit=200`, { schema: RunEventList });
          if (disposed) return;
          absorb(page.items);
        } catch {
          // transient; the next poll retries
        }
        if (!disposed && polling) pollTimer = setTimeout(() => void poll(), POLL_MS);
      };

      if (typeof EventSource !== "undefined") {
        setTransport("sse");
        source = new EventSource(`${API_PREFIX}/companies/${companyId}/runs/${runId}/events/stream?after=${after.current}`);
        for (const kind of KINDS) {
          source.addEventListener(kind, (raw) => {
            let frame: unknown;
            try {
              frame = JSON.parse((raw as MessageEvent).data);
            } catch {
              return; // a truncated or malformed frame: drop it, the next one arrives
            }
            const parsed = RunEvent.safeParse(frame);
            if (parsed.success) absorb([parsed.data]);
          });
        }
        source.addEventListener("open", () => {
          polling = false;
          // The stream is back; stop the fallback poll so only one transport is running.
          if (pollTimer) {
            clearTimeout(pollTimer);
            pollTimer = null;
          }
          if (!disposed) setTransport("sse");
        });
        source.addEventListener("error", () => {
          // EventSource reconnects by itself; while it is down, poll so nothing is missed.
          if (!polling && !disposed) {
            polling = true;
            setTransport("polling");
            pollTimer = setTimeout(() => void poll(), POLL_MS);
          }
        });
      } else {
        polling = true;
        setTransport("polling");
        pollTimer = setTimeout(() => void poll(), POLL_MS);
      }
      return () => {
        disposed = true;
        setTransport("idle");
        source?.close();
        if (pollTimer) clearTimeout(pollTimer);
      };
    });
  }, [companyId, runId, options.active, queryClient]);

  return { events, transport };
}
