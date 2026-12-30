"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { bareToolName, describeToolCall, toolDisplayName, type BlockedReason, type Run, type RunEvent } from "@hindsightai/shared";
import { Button } from "@hindsightai/ui";
import { isLiveStatus, useRunEvents } from "@/lib/api/runs";
import { formatCount, formatMoney } from "@/lib/format";
import { useRunStream } from "@/lib/run-stream";
import { BlockedReasonLine } from "@/components/blocked-reason";
import { useCompanyMaybe } from "@/components/company-context";
import { Link } from "@/i18n/navigation";
import { agentsHref } from "@/components/nav-items";
import { Markdown } from "@/components/markdown";
import { RunOutput } from "@/components/runs/run-output";
import { RunStatusBadge } from "@/components/runs/run-status-badge";

/**
 * Why a failed run failed, in a sentence.
 *
 * The page showed a red "Failed" pill and nothing else. Five runs failed in four minutes on a live company and
 * every one of them was a dead end: the Boss could read the status, open the system group, see that the process
 * started, and learn nothing. `failureCode` and `failureMessage` were on the run the whole time.
 */
const EXPLAINED: readonly string[] = ["adapter_failed", "model_access", "auth_required", "provider_quota", "transient_upstream", "environment_unavailable", "configuration", "setup_invalid", "deadline", "orphaned", "watchdog_killed", "max_turns", "cancelled"];

function WhyItFailed({ run }: { run: Run }) {
  const t = useTranslations("runs");
  const company = useCompanyMaybe();
  const th = useTranslations("agents.harness");
  if (run.status !== "failed") return null;
  const known = run.failureCode !== null && EXPLAINED.includes(run.failureCode);
  return (
    <p role="status" className="rounded-[10px] border border-destructive/30 bg-destructive/5 p-3 text-[13px] leading-[19px] text-foreground">
      {known ? t(`whyFailed.${run.failureCode}`) : t("whyFailedUnknown")}
      {run.failureCode === "model_access" && company && <Link className="ml-1 text-primary underline" href={`${agentsHref(company.slug)}/${run.agentId}/harness`}>{th("chooseModel")}</Link>}
      {/* The harness's own words, when it left any. They are not written for the Boss, so they come second. */}
      {run.failureMessage ? <span className="mt-1 block font-mono text-[12px] text-muted-foreground">{run.failureMessage}</span> : null}
    </p>
  );
}

/** The event kinds that reach the system group and have their own words; anything else is labelled as a system line. */
const SYSTEM_KINDS: readonly string[] = ["system", "stderr", "adapter", "comment_delivered"];

type Block = { kind: "text"; text: string; key: string } | { kind: "tool"; tool: string; id: string | null; input: unknown; result: unknown; isError: boolean; key: string } | { kind: "group"; label: string; items: RunEvent[]; key: string };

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
      blocks.push({ kind: "tool", tool: String(e.data.tool ?? ""), id: typeof e.data.id === "string" ? e.data.id : null, input: e.data.input, result: undefined, isError: false, key: `u-${e.seq}-${e.id}` });
    } else if (e.kind === "tool_result") {
      // Part 8: a result that names its call answers that call. One that names none answers the last open call.
      const id = typeof e.data.id === "string" ? e.data.id : null;
      const open = [...blocks].reverse().filter((b): b is Extract<Block, { kind: "tool" }> => b.kind === "tool" && b.result === undefined);
      const last = (id ? open.find((b) => b.id === id) : undefined) ?? open[0];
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

type ToolBlock = Extract<Block, { kind: "tool" }>;
export type Step = Exclude<Block, ToolBlock> | { kind: "steps"; tools: ToolBlock[]; key: string };

/**
 * Tool calls in a row become one step. A message or a system line ends the step. Web calls in a row are a step of
 * their own, so the pages they read sit on one line.
 */
export function groupSteps(blocks: Block[]): Step[] {
  const steps: Step[] = [];
  for (const block of blocks) {
    const last = steps[steps.length - 1];
    if (block.kind !== "tool") steps.push(block);
    else if (last?.kind === "steps" && isWebStep(last.tools[0]!.tool) === isWebStep(block.tool)) last.tools.push(block);
    else steps.push({ kind: "steps", tools: [block], key: `s-${block.key}` });
  }
  return steps;
}

const WEB_SEARCH: readonly string[] = ["web_search", "WebSearch"];
/** Every call that reads the web. Its result names the pages it read. */
const WEB_STEPS: readonly string[] = [...WEB_SEARCH, "web_browse", "web_find_in_page", "web_open_page"];

export const isWebStep = (tool: string): boolean => WEB_STEPS.includes(bareToolName(tool));

/** The address a page open went to, when it is an http or https address. */
export function openedPage(tool: string, input: unknown): string | null {
  if (bareToolName(tool) !== "web_open_page") return null;
  const url = record(input)?.url;
  return typeof url === "string" && /^https?:\/\//i.test(url) ? url : null;
}

export const isWebSearch = (tool: string): boolean => WEB_SEARCH.includes(bareToolName(tool));

const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

/** The words the agent searched for. The adapter sends `query`, and some harnesses send `queries`. */
export function searchQueries(input: unknown): string[] {
  const fields = record(input);
  if (!fields) return typeof input === "string" && input.trim() ? [input.trim()] : [];
  const out: string[] = [];
  if (typeof fields.query === "string" && fields.query.trim()) out.push(fields.query.trim());
  if (Array.isArray(fields.queries)) for (const query of fields.queries) if (typeof query === "string" && query.trim() && !out.includes(query.trim())) out.push(query.trim());
  return out;
}

export interface ResultPage {
  url: string;
  title: string | null;
}

/** The words for a page in a list: its title, or the host of its address. */
export function pageName(page: ResultPage): string {
  if (page.title) return page.title;
  try {
    return new URL(page.url).host;
  } catch {
    return page.url;
  }
}

/** The pages a run of web calls read, in order, each once. A page open with no result still names the page it opened. */
export function stepPages(tools: readonly { tool: string; input: unknown; result: unknown }[]): ResultPage[] {
  const pages: ResultPage[] = [];
  const add = (page: ResultPage) => {
    if (!pages.some((known) => known.url === page.url)) pages.push(page);
  };
  for (const tool of tools) {
    if (!isWebStep(tool.tool)) continue;
    const found = resultPages(tool.result);
    found.forEach(add);
    const opened = openedPage(tool.tool, tool.input);
    if (opened && found.length === 0) add({ url: opened, title: null });
  }
  return pages;
}

/** The pages a search returned, each once. Only http and https addresses become links. */
export function resultPages(result: unknown): ResultPage[] {
  const fields = record(result);
  const list = Array.isArray(result) ? result : fields ? (Array.isArray(fields.pages) ? fields.pages : Array.isArray(fields.results) ? fields.results : Array.isArray(fields.sources) ? fields.sources : []) : [];
  const pages: ResultPage[] = [];
  for (const item of list) {
    const page = record(item);
    const url = typeof item === "string" ? item : typeof page?.url === "string" ? page.url : null;
    if (!url || !/^https?:\/\//i.test(url) || pages.some((known) => known.url === url)) continue;
    const title = typeof page?.title === "string" && page.title.trim() ? page.title.trim() : null;
    pages.push({ url, title });
  }
  return pages;
}

const pretty = (text: string): string => {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
};

/** A tool's result as text a person can read. An MCP result wraps its text in `content`, so the text comes out of the wrapper. */
export function readableResult(result: unknown): string {
  if (result === undefined || result === null) return "";
  if (typeof result === "string") return pretty(result);
  const wrapped = record(result)?.content;
  if (Array.isArray(wrapped) && wrapped.every((part) => typeof record(part)?.text === "string")) return wrapped.map((part) => pretty(String(record(part)!.text))).join("\n\n");
  return JSON.stringify(result, null, 2);
}

const hasInput = (input: unknown): boolean => input !== undefined && input !== null && !(record(input) && Object.keys(record(input)!).length === 0);

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

/** The sentence for one call. A search names its words. Any other tool uses the shared label, which names an unknown tool by its name. */
function useToolLabel() {
  const t = useTranslations("runs");
  return (tool: ToolBlock): string => {
    if (isWebSearch(tool.tool)) {
      const queries = searchQueries(tool.input);
      return queries.length > 0 ? t("searchedWeb", { query: queries.join(", ") }) : describeToolCall(tool.tool).label;
    }
    const pattern = bareToolName(tool.tool) === "web_find_in_page" ? record(tool.input)?.pattern : undefined;
    if (typeof pattern === "string" && pattern.trim()) return t("searchedInPage", { pattern: pattern.trim() });
    return describeToolCall(tool.tool).label;
  };
}

/** The sentence for a step: each kind of call once, in order. All searches in the step go into one part. */
export function stepLabel(tools: ToolBlock[], label: (tool: ToolBlock) => string, searched: (queries: string[]) => string): string {
  const parts: string[] = [];
  const queries: string[] = [];
  let searchAt = -1;
  for (const tool of tools) {
    if (isWebSearch(tool.tool)) {
      if (searchAt < 0) {
        searchAt = parts.length;
        parts.push("");
      }
      for (const query of searchQueries(tool.input)) if (!queries.includes(query)) queries.push(query);
      continue;
    }
    const words = label(tool);
    if (!parts.includes(words)) parts.push(words);
  }
  if (searchAt >= 0) parts[searchAt] = searched(queries);
  return parts.map((part, index) => (index === 0 ? part : lowerFirst(part))).join(", ");
}

/** One call: its sentence, and when opened, the tool's name, the pages it found, its input and its result. */
function ToolStep({ tool, bare = false }: { tool: ToolBlock; bare?: boolean }) {
  const t = useTranslations("runs");
  const label = useToolLabel();
  const pages = isWebStep(tool.tool) ? resultPages(tool.result) : [];
  const result = readableResult(tool.result);
  return (
    <details className={bare ? undefined : "rounded-[10px] border border-border/60"}>
      {/* The sentence, not the name the model used: "Listed the goals", with the raw name one hover away. */}
      <summary className="cursor-pointer px-3 py-2 text-[12px] text-muted-foreground">
        {label(tool)}
        {tool.isError ? ` · ${t("toolFailed")}` : ""}
      </summary>
      <dl className="flex flex-col gap-1 px-3 pb-3 text-[12px]">
        <dt className="text-muted-foreground">{t("stepTool")}</dt>
        <dd>{toolDisplayName(tool.tool)}</dd>
        {pages.length > 0 ? (
          <>
            <dt className="text-muted-foreground">{t("stepPages")}</dt>
            <dd>
              <ul className="flex flex-col gap-0.5">
                {pages.map((page) => (
                  <li key={page.url} className="min-w-0 truncate">
                    <a href={page.url} target="_blank" rel="noreferrer noopener" className="text-primary hover:underline">
                      {page.title ?? page.url}
                    </a>
                  </li>
                ))}
              </ul>
            </dd>
          </>
        ) : null}
        {hasInput(tool.input) ? (
          <>
            <dt className="text-muted-foreground">{t("stepInput")}</dt>
            <dd>
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono">{typeof tool.input === "string" ? tool.input : JSON.stringify(tool.input, null, 2)}</pre>
            </dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">{t("stepResult")}</dt>
        <dd>{result ? <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono">{result}</pre> : <span className="text-muted-foreground">{t("stepNoResult")}</span>}</dd>
      </dl>
    </details>
  );
}

/** Calls in a row as one line that names what they did. It opens to each call. One call stands alone. */
function StepGroup({ tools }: { tools: ToolBlock[] }) {
  const label = useToolLabel();
  if (isWebStep(tools[0]!.tool)) return <WebStepGroup tools={tools} />;
  if (tools.length === 1) return <ToolStep tool={tools[0]!} />;
  return (
    <details className="rounded-[10px] border border-border/60">
      <StepSummary tools={tools} label={label} />
      <ol className="flex flex-col gap-2 px-3 pb-3">
        {tools.map((tool) => (
          <li key={tool.key}>
            <ToolStep tool={tool} />
          </li>
        ))}
      </ol>
    </details>
  );
}

function StepSummary({ tools, label }: { tools: ToolBlock[]; label: (tool: ToolBlock) => string }) {
  const t = useTranslations("runs");
  const failed = tools.some((tool) => tool.isError);
  const words = stepLabel(tools, label, (queries) => (queries.length > 0 ? t("searchedWeb", { query: queries.join(", ") }) : describeToolCall("web_search").label));
  return (
    <summary className="cursor-pointer px-3 py-2 text-[12px] text-muted-foreground">
      {words}
      <span className="tabular-nums"> · {t("stepCount", { count: tools.length })}</span>
      {failed ? ` · ${t("toolFailed")}` : ""}
    </summary>
  );
}

/**
 * Web calls in a row as one step: the line that says what the agent did, and under it the
 * pages it read, each a link. The line opens to each call. Only http and https addresses become links.
 */
function WebStepGroup({ tools }: { tools: ToolBlock[] }) {
  const t = useTranslations("runs");
  const label = useToolLabel();
  const pages = stepPages(tools);
  return (
    <div data-testid="web-step" className="rounded-[10px] border border-border/60">
      {tools.length === 1 ? (
        <ToolStep tool={tools[0]!} bare />
      ) : (
        <details>
          <StepSummary tools={tools} label={label} />
          <ol className="flex flex-col gap-2 px-3 pb-3">
            {tools.map((tool) => (
              <li key={tool.key}>
                <ToolStep tool={tool} />
              </li>
            ))}
          </ol>
        </details>
      )}
      {pages.length > 0 ? (
        <ul aria-label={t("pagesRead")} className="flex flex-wrap gap-x-3 gap-y-0.5 px-3 pb-2 text-[12px]">
          {pages.map((page) => (
            <li key={page.url} className="min-w-0 max-w-full truncate">
              <a href={page.url} target="_blank" rel="noreferrer noopener" title={page.url} className="text-primary hover:underline">
                {pageName(page)}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Readable and raw modes over one run: the stream while it is live, the stored events after.
 * `compact` is the task thread's form. The run block above it shows the status and the summary, and it puts the raw
 * output in its own fold, so the transcript shows only the messages and the steps.
 */
export function RunTranscript({ run, companyId, blockedReason, compact = false }: { run: Run; companyId: string; blockedReason: BlockedReason | null; compact?: boolean | undefined }) {
  const t = useTranslations("runs");
  // The agent writes Markdown. A task identifier in it links to its task, as in a comment.
  const slug = useCompanyMaybe()?.slug;
  const live = isLiveStatus(run.status);
  const stream = useRunStream(companyId, run.id, { active: live });
  const stored = useRunEvents(companyId, run.id, { enabled: !live });
  const [mode, setMode] = useState<"nice" | "raw">("nice");
  const storedItems = stored.data?.items;
  const grouped = useMemo(() => groupEvents(live ? stream.events : (storedItems ?? [])), [live, stream.events, storedItems]);
  // P10: the summary is the agent's last paragraph. The header shows it, so the body leaves that paragraph out.
  const blocks = useMemo(() => {
    const summary = run.summary?.trim();
    const last = grouped.findLastIndex((b) => b.kind === "text");
    const lastBlock = grouped[last];
    return groupSteps(summary && lastBlock?.kind === "text" && lastBlock.text.trim() === summary ? grouped.filter((_, index) => index !== last) : grouped);
  }, [grouped, run.summary]);
  const usage = run.usage;
  return (
    <section aria-label={t("transcript")} className="flex flex-col gap-4">
      {compact ? null : (
        <header className="flex flex-wrap items-center gap-2 text-[12px] leading-[17px] text-muted-foreground">
          <RunStatusBadge status={run.status} />
          {usage ? <span className="tabular-nums">{t("usageLine", { input: formatCount(usage.inputTokens), output: formatCount(usage.outputTokens), cached: formatCount(usage.cachedInputTokens) })}</span> : null}
          {run.billedCents !== null ? <span>· {formatMoney(run.billedCents)}</span> : null}
          {run.summary ? (
            <Markdown slug={slug} className="basis-full text-[12px] leading-[17px]">
              {run.summary}
            </Markdown>
          ) : null}
          <span className="ml-auto inline-flex gap-1">
            <Button variant={mode === "nice" ? "secondary" : "ghost"} size="sm" onClick={() => setMode("nice")}>
              {t("modeNice")}
            </Button>
            <Button variant={mode === "raw" ? "secondary" : "ghost"} size="sm" onClick={() => setMode("raw")}>
              {t("modeRaw")}
            </Button>
          </span>
        </header>
      )}
      {(!compact || run.failureCode === "model_access") && <WhyItFailed run={run} />}
      <BlockedReasonLine reason={blockedReason} />
      {mode === "raw" && !compact ? (
        <RunOutput run={run} companyId={companyId} live={live} defaultOpen />
      ) : (
        <ol className="flex flex-col gap-2 text-[13px] leading-[19px]">
          {blocks.map((b) =>
            b.kind === "text" ? (
              <li key={b.key} className="rounded-[10px] bg-card p-3">
                <Markdown slug={slug}>{b.text}</Markdown>
              </li>
            ) : b.kind === "steps" ? (
              <li key={b.key}>
                <StepGroup tools={b.tools} />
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
