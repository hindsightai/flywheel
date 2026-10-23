"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { describeToolCall, type BlockedReason, type Run, type RunEvent } from "@hindsight-os/shared";
import { Button } from "@hindsight-os/ui";
import { isLiveStatus, useRunEvents } from "@/lib/api/runs";
import { formatMoney } from "@/lib/format";
import { useRunStream } from "@/lib/run-stream";
import { BlockedReasonLine } from "@/components/blocked-reason";
import { RunOutput } from "@/components/runs/run-output";
import { RunStatusBadge } from "@/components/runs/run-status-badge";

/** The event kinds that reach the system group and have their own words; anything else is labelled as a system line. */
const SYSTEM_KINDS: readonly string[] = ["system", "stderr", "adapter", "comment_delivered"];

type Block = { kind: "text"; text: string; key: string } | { kind: "tool"; tool: string; input: unknown; result: unknown; isError: boolean; key: string } | { kind: "group"; label: string; items: RunEvent[]; key: string };

/** Assistant text as paragraphs; a tool_use and its tool_result as one collapsible row; stderr/system/adapter/watchdog grouped and collapsed. */
export function groupEvents(events: RunEvent[]): Block[] {
  const blocks: Block[] = [];
  let noise: RunEvent[] = [];
  const flush = () => {
    if (noise.length) blocks.push({ kind: "group", label: "system", items: noise, key: `g-${noise[0]!.seq}` });
    noise = [];
  };
  for (const e of events) {
    if (e.kind === "assistant") {
      flush();
      blocks.push({ kind: "text", text: String(e.data.text ?? ""), key: `t-${e.seq}-${e.id}` });
    } else if (e.kind === "tool_use") {
      flush();
      blocks.push({ kind: "tool", tool: String(e.data.tool ?? ""), input: e.data.input, result: undefined, isError: false, key: `u-${e.seq}-${e.id}` });
    } else if (e.kind === "tool_result") {
      const last = [...blocks].reverse().find((b) => b.kind === "tool" && b.result === undefined);
      if (last && last.kind === "tool") {
        last.result = e.data.content;
        last.isError = e.data.isError === true;
      }
    } else if (e.kind === "status" || e.kind === "usage" || e.kind === "effect" || e.kind === "log") {
      // shown in the header, not the body
    } else {
      noise.push(e);
    }
  }
  flush();
  return blocks;
}

/** Paperclip's readable/raw modes over one run: the stream while it is live, the stored events after. */
export function RunTranscript({ run, companyId, blockedReason }: { run: Run; companyId: string; blockedReason: BlockedReason | null }) {
  const t = useTranslations("runs");
  const live = isLiveStatus(run.status);
  const stream = useRunStream(companyId, run.id, { active: live });
  const stored = useRunEvents(companyId, run.id, { enabled: !live });
  const [mode, setMode] = useState<"nice" | "raw">("nice");
  const storedItems = stored.data?.items;
  const blocks = useMemo(() => groupEvents(live ? stream.events : (storedItems ?? [])), [live, stream.events, storedItems]);
  const usage = run.usage;
  return (
    <section aria-label={t("transcript")} className="flex flex-col gap-4">
      <header className="flex flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
        <RunStatusBadge status={run.status} />
        {usage ? <span className="tabular-nums">{t("usageLine", { input: usage.inputTokens, output: usage.outputTokens, cached: usage.cachedInputTokens })}</span> : null}
        {run.billedCents !== null ? <span>· {formatMoney(run.billedCents)}</span> : null}
        {run.summary ? <span className="basis-full text-foreground">{run.summary}</span> : null}
        <span className="ml-auto inline-flex gap-1">
          <Button variant={mode === "nice" ? "secondary" : "ghost"} size="sm" onClick={() => setMode("nice")}>
            {t("modeNice")}
          </Button>
          <Button variant={mode === "raw" ? "secondary" : "ghost"} size="sm" onClick={() => setMode("raw")}>
            {t("modeRaw")}
          </Button>
        </span>
      </header>
      <BlockedReasonLine reason={blockedReason} />
      {mode === "raw" ? (
        <RunOutput run={run} companyId={companyId} live={live} defaultOpen />
      ) : (
        <ol className="flex flex-col gap-2 text-[13px] leading-[19px]">
          {blocks.map((b) =>
            b.kind === "text" ? (
              <li key={b.key} className="whitespace-pre-wrap rounded-[10px] bg-card p-3">
                {b.text}
              </li>
            ) : b.kind === "tool" ? (
              <li key={b.key}>
                <details className="rounded-[10px] border border-border/60">
                  {/* The sentence, not the name the model used: "Listed the goals", with the raw name one hover away. */}
                  <summary className="cursor-pointer px-3 py-2 text-[12px] text-muted-foreground" title={b.tool}>
                    {describeToolCall(b.tool).label}
                    {b.isError ? ` · ${t("toolFailed")}` : ""}
                  </summary>
                  <pre className="max-h-60 overflow-auto px-3 pb-3 font-mono text-[12px]">{JSON.stringify({ tool: b.tool, input: b.input, result: b.result }, null, 2)}</pre>
                </details>
              </li>
            ) : (
              <li key={b.key}>
                <details className="rounded-[10px] border border-border/60">
                  <summary className="cursor-pointer px-3 py-2 text-[12px] text-muted-foreground">{t("systemGroup", { count: b.items.length })}</summary>
                  <ul className="px-3 pb-3 font-mono text-[12px] text-muted-foreground">
                    {b.items.map((e) => (
                      <li key={`${e.seq}-${e.id}`}>
                        {e.kind === "watchdog" ? t("event.watchdog", { level: t(`watchdogLevel.${String(e.data.level ?? "ok")}`) }) : `${t(SYSTEM_KINDS.includes(e.kind) ? `event.${e.kind}` : "event.system")}: ${JSON.stringify(e.data)}`}
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ),
          )}
        </ol>
      )}
    </section>
  );
}
