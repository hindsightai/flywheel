"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import type { RunEvent } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { useRunStream } from "@/lib/run-stream";
import styles from "./chief-home.module.css";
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
 * While the Chief's run is live: her newest line in the log, with the caret, filling as her words stream; until the
 * first word, the eyebrow says she is speaking. The run's status frame refreshes the Chief's state, `liveRunId` goes
 * null, this unmounts, and the finished comment is already in the transcript.
 */
export function LiveReply({ companyId, runId, chiefName }: { companyId: string; runId: string; chiefName: string }) {
  const t = useTranslations("chief");
  const stream = useRunStream(companyId, runId, { active: true });
  const text = spokenSoFar(stream.events);
  const sayRef = useRef<HTMLDivElement>(null);
  // Her words grow at the end of the log; the reader follows them down.
  useEffect(() => scrollToEnd(sayRef.current), [text.length]);
  return (
    <article data-testid="live-reply" aria-label={chiefName} data-side="left" className={cn(styles.line, styles.speaking)}>
      <div className={styles.who}>{chiefName}</div>
      {text ? (
        <div ref={sayRef} className={styles.say}>
          {text}
          <span className={styles.cursor} aria-hidden="true" />
        </div>
      ) : (
        // Only the eyebrow is announced: `aria-busy` on the whole line would mute her words for assistive tech.
        <p aria-live="polite" className={styles.eyebrow}>
          {t("typing", { name: chiefName })}
          <span className={styles.cursor} aria-hidden="true" />
        </p>
      )}
    </article>
  );
}
