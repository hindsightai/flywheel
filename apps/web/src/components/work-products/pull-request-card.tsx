"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ExternalLink, GitPullRequest } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ApprovePayload, PullRequestState, PullRequestView } from "@hindsight-os/shared";
import { Badge, Button, SectionLabel } from "@hindsight-os/ui";
import { queryKeys } from "@/lib/api/keys";
import { usePullRequest } from "@/lib/api/pull-requests";

/** Text from GitHub becomes a link, so only a plain web address goes through. The server checks this too. */
const webAddress = (url: string | null): string | null => {
  // eslint-disable-next-line no-control-regex -- this check exists to refuse control characters.
  if (!url || /[\u0000-\u0020\u007f]/.test(url)) return null;
  try {
    const parsed = new URL(url);
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.username || parsed.password) return null;
    return url;
  } catch {
    return null;
  }
};

/** The host a person's browser opens. The person sees it before the click, because a host of the repository names the address. */
const hostOf = (href: string): string => new URL(href).host;

/** The commit a person sees now. */
const headOf = (pull: Pick<PullRequestView, "headSha" | "lastPushedSha">): string | null => pull.headSha ?? pull.lastPushedSha;

/** The preview address plus the path of the page a person must see. Null until the preview of the newest commit is ready. */
export function finishedPageHref(pull: Pick<PullRequestView, "previewState" | "previewUrl" | "previewPath">): string | null {
  const base = pull.previewState === "ready" ? webAddress(pull.previewUrl) : null;
  return base ? `${base.replace(/\/$/, "")}${pull.previewPath ?? ""}` : null;
}

/** A link that leaves the product. A host can refuse an embedded page and can ask for a sign-in, so the page opens in a new tab. */
function OutLink({ href, children, primary = false }: { href: string; children: React.ReactNode; primary?: boolean }) {
  if (primary) {
    return (
      <Button asChild size="sm" className="self-start">
        <a href={href} target="_blank" rel="noopener noreferrer">
          {children}
          <ExternalLink aria-hidden className="size-3.5" />
        </a>
      </Button>
    );
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[13px] text-primary hover:underline">
      {children}
      <ExternalLink aria-hidden className="size-3" />
    </a>
  );
}

export type ApproveBlock = "building" | "pushing" | "changed" | "failed" | "closed" | "unreadable";

/** Why a person cannot approve this request now, or null. The server refuses the same cases. This only says so before the click. */
export function approveBlockOf(pull: PullRequestView, previewCommit: string | undefined): ApproveBlock | null {
  if (pull.state === "pushing") return "pushing";
  if (pull.state === "merged" || pull.state === "closed" || pull.number === null) return "closed";
  if (pull.previewState === "building") return pull.previewFailed ? "failed" : "building";
  return previewCommit !== undefined && headOf(pull) !== previewCommit ? "changed" : null;
}

/**
 * What an approval on a preview needs. A request with no preview, such as any request of a function with no repository, gets
 * `applies: false`, and the card stays as it is.
 */
export function usePreviewGate(companyId: string, payload: ApprovePayload | null, options: { unreadable?: boolean } = {}) {
  const workProductId = payload?.previewWorkProductId ?? null;
  const query = usePullRequest(companyId, workProductId, { live: true });
  const pull = query.data ?? null;
  const client = useQueryClient();
  const taskId = payload?.effect?.kind === "send_out" ? payload.effect.taskId : null;
  const seen = pull ? headOf(pull) : null;
  // A later done writes a new commit on the request. This card then reads the request again, so it can show the new page.
  useEffect(() => {
    if (taskId && seen && seen !== payload?.previewCommit) void client.invalidateQueries({ queryKey: queryKeys.interactions(companyId, taskId) });
  }, [client, companyId, taskId, seen, payload?.previewCommit]);
  const block: ApproveBlock | null = options.unreadable ? "unreadable" : pull ? approveBlockOf(pull, payload?.previewCommit) : workProductId !== null ? "building" : null;
  /** What the Approve button sends. The server refuses an approval of a commit the person did not see. */
  const accept = pull && seen ? { previewCommit: seen } : {};
  return { applies: workProductId !== null, pull, block, accept };
}

/** A person cannot act on a request the page cannot read. An approval with no link and no block would approve the unknown. */
export function BlockedRequest() {
  const t = useTranslations("pullRequest");
  return (
    <p role="status" className="text-[13px] text-warning-text">
      {t("approveBlocked.unreadable")}
    </p>
  );
}

/** The first thing a person reads on an approval: the finished page, or why it cannot be opened. */
export function PreviewLead({ pull, block }: { pull: PullRequestView | null; block: ApproveBlock | null }) {
  const t = useTranslations("pullRequest");
  if (!pull) return null;
  const href = finishedPageHref(pull);
  return (
    <div data-testid="preview-lead" className="flex flex-col gap-1.5">
      {href ? (
        <>
          <OutLink href={href} primary>
            {t("openFinishedPage")}
          </OutLink>
          <p className="text-[12px] text-muted-foreground">{t("opensInNewTab", { host: hostOf(href) })}</p>
        </>
      ) : pull.previewState === "none" ? (
        <>
          <p className="text-[13px] text-foreground">{t("noPreview")}</p>
          {pull.url ? <OutLink href={pull.url}>{t("readPullRequest")}</OutLink> : null}
        </>
      ) : null}
      {block ? (
        <p role="status" className="text-[13px] text-warning-text">
          {t(`approveBlocked.${block}`)}
        </p>
      ) : null}
    </div>
  );
}

const STATE_VARIANT: Record<PullRequestState, "neutral" | "default" | "info" | "success" | "warning"> = { pushing: "warning", draft: "neutral", ready: "info", merged: "success", closed: "neutral" };

type CheckResult = "passed" | "failed" | "running";
const FAILED = new Set(["failure", "timed_out", "startup_failure", "action_required", "error"]);
const PASSED = new Set(["success", "neutral", "skipped"]);
const resultOf = (word: string | null): CheckResult => (word === null ? "running" : FAILED.has(word) ? "failed" : PASSED.has(word) ? "passed" : "running");
const RESULT_VARIANT: Record<CheckResult, "success" | "destructive" | "neutral"> = { passed: "success", failed: "destructive", running: "neutral" };

/**
 * The pull request of one work product: its number, its state, its checks and its links. It draws nothing with no pull
 * request. A merged or closed one is a record, so it offers no finished page and no action.
 */
export function PullRequestCard({ companyId, workProductId }: { companyId: string; workProductId: string | null }) {
  const t = useTranslations("pullRequest");
  const query = usePullRequest(companyId, workProductId);
  const pull = query.data;
  if (!pull) return null;
  const finished = pull.state === "merged" || pull.state === "closed";
  const state = pull.state ?? "pushing";
  const href = finished ? null : finishedPageHref(pull);
  const changedSinceApproval = !finished && pull.approvedSha !== null && headOf(pull) !== pull.approvedSha;
  const checks = [...pull.checks.map((check) => ({ name: check.name, result: resultOf(check.status === "completed" ? check.conclusion : null) })), ...pull.statuses.map((status) => ({ name: status.context, result: resultOf(status.state === "pending" ? null : status.state) }))];

  return (
    <section data-testid="pull-request-card" aria-label={t("title")} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <GitPullRequest aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <h3 className="text-[13px] font-semibold text-foreground">{t("title")}</h3>
          {pull.number !== null ? <span className="text-[13px] text-muted-foreground">{t("number", { number: pull.number })}</span> : null}
          <Badge variant={STATE_VARIANT[state]}>{t(`state.${state}`)}</Badge>
        </div>
        {pull.url ? <OutLink href={pull.url}>{t("openOnGithub")}</OutLink> : null}
      </div>

      {pull.note ? (
        <p role="status" className="text-[13px] text-warning-text">
          {pull.note}
        </p>
      ) : null}

      {changedSinceApproval ? (
        <div data-testid="changed-since-approval" className="flex flex-col gap-1 rounded-md border border-warning/40 bg-warning/5 p-3">
          <p className="text-[13px] font-medium text-warning-text">{t("changedSinceApproval")}</p>
          <p className="text-[12.5px] text-muted-foreground">{t("changedSinceApprovalDetail")}</p>
          {href ? <OutLink href={href}>{t("openNewPreview", { host: hostOf(href) })}</OutLink> : null}
        </div>
      ) : null}

      {finished ? null : (
        <div className="flex flex-col gap-1.5">
          <SectionLabel>{t("preview")}</SectionLabel>
          {href ? <OutLink href={href}>{t("openFinishedPage")}</OutLink> : null}
          {pull.previewState === "none" ? <p className="text-[13px] text-muted-foreground">{t("noPreview")}</p> : null}
          {pull.previewState === "building" ? <p className="text-[13px] text-muted-foreground">{pull.previewFailed ? t("previewFailed") : t("previewBuilding")}</p> : null}
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <SectionLabel>{t("checks")}</SectionLabel>
        {checks.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{t("noChecks")}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {checks.map((check) => (
              <li key={check.name} className="flex items-center justify-between gap-3 text-[13px]">
                <span className="min-w-0 break-words text-foreground">{check.name}</span>
                <Badge variant={RESULT_VARIANT[check.result]} className="shrink-0">
                  {t(`checkResult.${check.result}`)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
