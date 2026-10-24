"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import type { RunEvent } from "@hindsight-os/shared";
import { useRunStream } from "@/lib/run-stream";
import { Markdown } from "@/components/markdown";
import { scrollToEnd } from "./transcript";

/** Everything the Chief has said so far in this run, in order. Each `assistant` frame is a paragraph. */
export function spokenSoFar(events: RunEvent[]): string {
  return events
    .filter((event) => event.kind === "assistant")
    .map((event) => String(event.data.text ?? "").trim())
    .filter(Boolean)
    .join("\n\n");
}

/**
 * While the Chief's run is live: the "typing" line, and her words as they stream. The run's status frame refreshes
 * the Chief's state, `liveRunId` goes null, this unmounts, and the finished comment is already in the transcript.
 */
export function LiveReply({ companyId, runId, chiefName }: { companyId: string; runId: string; chiefName: string }) {
  const t = useTranslations("chief");
  const stream = useRunStream(companyId, runId, { active: true });
  const text = spokenSoFar(stream.events);
  const endRef = useRef<HTMLDivElement>(null);
  // Her words grow under the transcript; the reader follows them down.
  useEffect(() => scrollToEnd(endRef.current), [text.length]);
  return (
    <section data-testid="live-reply" className="flex max-w-[85%] flex-col items-start gap-1 self-start">
      {/* Only the typing line is announced: `aria-busy` on the whole region would mute her words for assistive tech. */}
      <p aria-live="polite" className="px-1 text-[12px] leading-[17px] text-muted-foreground">
        <span className="animate-pulse">{t("typing", { name: chiefName })}</span>
      </p>
      {text ? (
        <div ref={endRef} className="rounded-lg border border-border bg-card px-4 py-3">
          <Markdown>{text}</Markdown>
        </div>
      ) : null}
    </section>
  );
}
