"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RunEvent, RunEventList } from "@hindsight-os/shared";
import { apiFetch, API_PREFIX } from "./api/client";
import { queryKeys } from "./api/keys";

const POLL_MS = 3000;
const KINDS = ["status", "system", "assistant", "tool_use", "tool_result", "stderr", "usage", "adapter", "watchdog", "effect", "comment_delivered"] as const;

export interface RunStreamState {
  events: RunEvent[];
  transport: "sse" | "polling" | "idle";
}

/**
 * Live events for one run. SSE through the same-origin /api path when the browser has EventSource (the Next rewrite
 * proxies the stream); otherwise, and whenever the stream errors, a 3 s poll of the events route from the last seq.
 * Status frames invalidate the company queries so the task, the thread, and the run list refresh on their own.
 */
export function useRunStream(companyId: string, runId: string | null, options: { active: boolean }): RunStreamState {
  const queryClient = useQueryClient();
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [transport, setTransport] = useState<RunStreamState["transport"]>("idle");
  const after = useRef(0);

  useEffect(() => {
    setEvents([]);
    after.current = 0;
    if (!runId || !options.active) {
      setTransport("idle");
      return;
    }
    let disposed = false;
    let source: EventSource | null = null;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;

    const absorb = (incoming: RunEvent[]) => {
      if (incoming.length === 0) return;
      setEvents((prev) => {
        const seen = new Set(prev.map((e) => e.seq));
        const fresh = incoming.filter((e) => e.seq === 0 || !seen.has(e.seq));
        return fresh.length ? [...prev, ...fresh] : prev;
      });
      for (const e of incoming) {
        if (e.seq > after.current) after.current = e.seq;
        if (e.kind === "status" || e.kind === "effect" || e.kind === "comment_delivered") void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });
      }
    };

    const poll = async () => {
      if (disposed) return;
      try {
        const page = await apiFetch(`/companies/${companyId}/runs/${runId}/events?after=${after.current}&limit=200`, { schema: RunEventList });
        absorb(page.items);
      } catch {
        // transient; the next poll retries
      }
      if (!disposed) pollTimer = setTimeout(() => void poll(), POLL_MS);
    };

    if (typeof EventSource !== "undefined") {
      setTransport("sse");
      source = new EventSource(`${API_PREFIX}/companies/${companyId}/runs/${runId}/events/stream?after=${after.current}`);
      for (const kind of KINDS) {
        source.addEventListener(kind, (raw) => {
          const parsed = RunEvent.safeParse(JSON.parse((raw as MessageEvent).data));
          if (parsed.success) absorb([parsed.data]);
        });
      }
      source.addEventListener("error", () => {
        // EventSource reconnects by itself; while it is down, poll so nothing is missed.
        if (!pollTimer && !disposed) {
          setTransport("polling");
          pollTimer = setTimeout(() => void poll(), POLL_MS);
        }
      });
    } else {
      setTransport("polling");
      pollTimer = setTimeout(() => void poll(), POLL_MS);
    }
    return () => {
      disposed = true;
      source?.close();
      if (pollTimer) clearTimeout(pollTimer);
    };
  }, [companyId, runId, options.active, queryClient]);

  return { events, transport };
}
