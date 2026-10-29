"use client";

import { useId, useState } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { InboxAction, InboxDecision } from "@hindsight-os/shared";
import { Button, Checkbox, IconButton, Input, Label, Textarea } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { companyHref } from "@/components/nav-items";
import { useAllowWebForAccessRequest, useDeclineAccessRequest, useSignInForAccessRequest } from "@/lib/api/access-requests";
import { useApproveApproval, useRejectApproval, useRequestRevision } from "@/lib/api/approvals";
import { useResolveBudgetIncident } from "@/lib/api/budgets";
import { useDismissInboxTask } from "@/lib/api/inbox";
import { useAnswerSecretProposal, useDeclineSecretProposal } from "@/lib/api/secrets-vault";
import { useApproveToolAction, useRejectToolAction } from "@/lib/api/tool-access";
import { useDecidePromotion } from "@/lib/api/trust";
import { renderDecisionSentence } from "@/lib/decisions";
import { formatDateTime, formatMoney } from "@/lib/format";
import { ApprovalSubject } from "@/components/approvals/approval-subject";

/** The action request behind a `tool_action` approval. It is in the payload because the approval is opened by the call. */
const actionRequestId = (payload: Record<string, unknown>): string | null => (typeof payload.toolActionRequestId === "string" ? payload.toolActionRequestId : null);

/**
 * One decision, one row: the sentence, the thing it is about, and at most three buttons. The first is `default`, the
 * second `outline`, and "Request changes" is `ghost` — never `gradient`, because the inbox renders one row per
 * decision and a gradient on each would be N primary actions on one view.
 */
export function DecisionRow({ decision, companyId, slug }: { decision: InboxDecision; companyId: string; slug: string }) {
  const t = useTranslations("decisions");
  const tb = useTranslations("budgets");
  const tt = useTranslations("tools");
  const ts = useTranslations("secrets");
  const approve = useApproveApproval(companyId);
  const reject = useRejectApproval(companyId);
  const revise = useRequestRevision(companyId);
  const resolveIncident = useResolveBudgetIncident(companyId);
  const decidePromotion = useDecidePromotion(companyId);
  const approveTool = useApproveToolAction(companyId);
  const rejectTool = useRejectToolAction(companyId);
  const answerSecret = useAnswerSecretProposal(companyId);
  const declineSecret = useDeclineSecretProposal(companyId);
  const declineAccess = useDeclineAccessRequest(companyId);
  const allowWeb = useAllowWebForAccessRequest(companyId);
  const signIn = useSignInForAccessRequest(companyId);
  const router = useRouter();
  const pending =
    approve.isPending ||
    reject.isPending ||
    revise.isPending ||
    resolveIncident.isPending ||
    decidePromotion.isPending ||
    approveTool.isPending ||
    rejectTool.isPending ||
    answerSecret.isPending ||
    declineSecret.isPending ||
    declineAccess.isPending ||
    allowWeb.isPending ||
    signIn.isPending;

  // The second step the two P5a rows have, and the only one either of them has: a tick box before a yes, and a
  // field before a credential. Neither is a page, a dialog, or a name to invent.
  const [remember, setRemember] = useState<boolean | null>(null);
  const [value, setValue] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // The Boss's words back to whoever asked. `null` is "not asking for changes"; "" is the open, empty box.
  const [changes, setChanges] = useState<string | null>(null);
  const fieldId = useId();
  /**
   * A team proposal is decided line by line here, where the Boss already was. The approvals page carried the boxes
   * and the inbox carried Approve or Decline, and the inbox is the page he reads.
   */
  const dismissTask = useDismissInboxTask(companyId);

  // The decision's own kind chooses both what is rendered and where each button posts, so the two cannot disagree —
  // a hire is shown as a hire and answered at the agent door, which activates the agent as well as closing the row.
  const run = (action: InboxAction) => {
    if (decision.kind === "approval" && action === "approve") return approve.mutate(decision.approval);
    if (decision.kind === "approval" && action === "decline") return reject.mutate(decision.approval);
    // Opens the box; the request is sent by the Send back button under it, because the words are the whole point.
    if (decision.kind === "approval" && action === "request_revision") return setChanges("");
    if (decision.kind === "budget_incident" && action === "keep_paused") return resolveIncident.mutate({ incidentId: decision.incident.id, body: { action: "keep_paused" } });
    // A warning paused nothing, so its second answer leaves the budget as it is and the warning stops asking.
    if (decision.kind === "budget_incident" && action === "dismiss_warning") return resolveIncident.mutate({ incidentId: decision.incident.id, body: { action: "dismiss_warning" } });
    if (decision.kind === "budget_incident" && action === "raise_budget")
      return resolveIncident.mutate({ incidentId: decision.incident.id, body: { action: "raise_budget_and_resume", amountCents: decision.incident.suggestedAmountCents } });
    if (decision.kind === "promotion") return decidePromotion.mutate({ id: decision.promotion.id, kind: decision.promotion.kind, action: action === "publish" ? "publish" : "keep_hidden" });
    if (decision.kind === "tool_approval") {
      // Approve opens the one checkbox and nothing else; the request is sent by the confirm button below, because
      // "allow this without asking next time" has to be answerable before the yes it changes.
      if (action === "approve") return setRemember(false);
      const requestId = actionRequestId(decision.approval.payload);
      // A tool call is declined at the tool door, never the generic approval route: only the tool door tells the
      // agent its call was refused, and a half-decided call would leave the invocation waiting for ever.
      if (requestId) return rejectTool.mutate(requestId);
      return reject.mutate(decision.approval);
    }
    if (decision.kind === "secret_proposal") {
      if (action === "answer") return setValue("");
      return declineSecret.mutate(decision.proposal.id);
    }
    // `connect` is a link, not a request (it is rendered as one below). `allow_web` is a request: no connector
    // grants `WebSearch` and `WebFetch`, so the server turns the asking agent's own switch on and closes the ask.
    if (decision.kind === "access_request" && action === "allow_web") return allowWeb.mutate(decision.request.id);
    /*
     * "Sign in once": the server opens a browser at the account's own sign-in page and answers where it is,
     * and the row goes to that task's Browser tab. The marketplace was here before, and it holds no card for
     * a site, so the Boss arrived at a search page that could not answer the ask he had just read.
     */
    if (decision.kind === "access_request" && action === "sign_in")
      return signIn.mutate({ id: decision.request.id }, { onSuccess: (where) => router.push(`${companyHref(slug, `tasks/${where.taskIdentifier}`)}?tab=browser`) });
    if (decision.kind === "access_request" && action === "decline") return declineAccess.mutate(decision.request.id);
  };

  const confirmTool = () => {
    if (decision.kind !== "tool_approval") return;
    const requestId = actionRequestId(decision.approval.payload);
    if (!requestId) return approve.mutate(decision.approval);
    approveTool.mutate({ requestId, body: { rememberForThisTool: remember === true, decisionNote: "" } });
  };

  const confirmSecret = () => {
    if (decision.kind !== "secret_proposal") return;
    // A `binding` proposal needs no value: the key already exists and the answer is only "yes, this agent may use it".
    answerSecret.mutate({ proposalId: decision.proposal.id, ...(decision.proposal.kind === "secret" ? { value: value ?? "" } : {}) });
  };

  // Where the decision lands: the task an answer unblocks, or the tasks an approval is holding up.
  const tasks =
    decision.kind === "approval" || decision.kind === "tool_approval"
      ? decision.tasks
      : decision.kind === "budget_incident" || decision.kind === "secret_proposal" || decision.kind === "access_request"
        ? []
        : decision.task
          ? [decision.task]
          : [];
  const answerAt = decision.kind === "question" ? decision.task : null;
  /** Where an answer is given: the task the question was raised on. */
  const answerHref = answerAt ? `/c/${slug}/tasks/${answerAt.identifier}` : null;

  /**
   * The ask in full, and the × — A7's two missing halves on this card.
   *
   * The ask is whatever the raiser wrote, unabridged, behind a `Details` fold: the sentence above is a
   * summary by construction, and the thing somebody needs in order to answer is often the paragraph the
   * summary left out. The × dismisses the row, and it is shown only where there is something to dismiss —
   * a budget incident and a credential request are not tasks and do not leave the inbox by being waved at,
   * so a × on those would be a button that does nothing.
   */
  const fullAsk =
    decision.kind === "approval" || decision.kind === "tool_approval"
      ? decision.approval.rationale
      : decision.kind === "secret_proposal"
        ? decision.proposal.justification
        : decision.kind === "access_request"
          ? decision.request.purpose
          : decision.kind === "promotion"
            ? decision.promotion.title
            : "";
  const dismissable = decision.kind === "question" ? decision.task : decision.kind === "promotion" ? decision.task : decision.kind === "approval" || decision.kind === "tool_approval" ? (decision.tasks[0] ?? null) : null;

  return (
    <li className="flex flex-col gap-3 border-b border-border/40 px-[21px] py-4 last:border-b-0">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-[13px] leading-[19px] text-foreground">{renderDecisionSentence(decision)}</p>
        {dismissable ? (
          <IconButton aria-label={t("card.dismiss")} disabled={pending || dismissTask.isPending} onClick={() => dismissTask.mutate(dismissable.id)}>
            <X className="size-4" aria-hidden />
          </IconButton>
        ) : null}
      </div>

      {decision.kind === "approval" ? <ApprovalSubject approval={decision.approval} compact /> : null}
      {decision.kind === "tool_approval" ? <ApprovalSubject approval={decision.approval} compact /> : null}
      {decision.kind === "budget_incident" ? (
        <p className="text-[12px] text-muted-foreground">{tb("amounts", { limit: formatMoney(decision.incident.amountLimitCents), observed: formatMoney(decision.incident.amountObservedCents) })}</p>
      ) : null}
      {decision.kind === "promotion" ? <p className="text-[13px] leading-[19px] text-foreground">{decision.promotion.title}</p> : null}
      {decision.kind === "secret_proposal" ? <p className="text-[13px] leading-[19px] text-muted-foreground">{decision.proposal.justification}</p> : null}
      {/* What the work reads from the account, in the asker's own words: it is the whole of what an operator decides from. */}
      {decision.kind === "access_request" ? <p className="text-[13px] leading-[19px] text-muted-foreground">{decision.request.purpose}</p> : null}

      {decision.kind === "tool_approval" && remember !== null ? (
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor={`${fieldId}-remember`} className="flex cursor-pointer items-center gap-2 text-[13px] text-foreground">
            <Checkbox id={`${fieldId}-remember`} aria-labelledby={`${fieldId}-remember-label`} checked={remember} onCheckedChange={(checked) => setRemember(checked === true)} />
            <span id={`${fieldId}-remember-label`}>{tt("remember")}</span>
          </label>
          <div className="flex-1" />
          <Button variant="outline" size="sm" disabled={pending} onClick={() => setRemember(null)}>
            {tt("cancel")}
          </Button>
          <Button variant="default" size="sm" disabled={pending} onClick={confirmTool}>
            {tt("confirmApprove")}
          </Button>
        </div>
      ) : null}

      {decision.kind === "secret_proposal" && value !== null ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Label htmlFor={`${fieldId}-value`}>{ts("value")}</Label>
            {/* `type="password"`, and nothing reads it back: the value goes straight into the vault from here. */}
            <Input id={`${fieldId}-value`} type="password" autoComplete="off" value={value} onChange={(event) => setValue(event.target.value)} />
          </div>
          <Button variant="outline" size="sm" disabled={pending} onClick={() => setValue(null)}>
            {tt("cancel")}
          </Button>
          <Button variant="default" size="sm" disabled={pending || value.length === 0} onClick={confirmSecret}>
            {tt("send")}
          </Button>
        </div>
      ) : null}

      {decision.kind === "approval" && changes !== null ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${fieldId}-changes`}>{t("card.changesLabel")}</Label>
          <Textarea id={`${fieldId}-changes`} rows={2} value={changes} placeholder={t("card.changesPlaceholder")} onChange={(event) => setChanges(event.target.value)} />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => setChanges(null)}>
              {t("card.cancelChanges")}
            </Button>
            <Button variant="outline" size="sm" disabled={pending || changes.trim() === ""} onClick={() => revise.mutate({ approval: decision.approval, decisionNote: changes.trim() })}>
              {t("card.sendBack")}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => setDetailsOpen(!detailsOpen)}
          aria-expanded={detailsOpen}
          aria-controls={detailsOpen ? `${fieldId}-details` : undefined}
          className="inline-flex w-fit items-center gap-1 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          {detailsOpen ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
          {t("card.details")}
        </button>
        {detailsOpen ? (
          <div id={`${fieldId}-details`} className="flex flex-col gap-1 text-[12px]">
            {fullAsk ? <p className="whitespace-pre-wrap text-foreground" data-testid="decision-full-ask">{fullAsk}</p> : null}
            <p className="text-muted-foreground">{t("card.raisedAt")}: {formatDateTime(decision.since)}</p>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {tasks.map((summary) => (
          <Link key={summary.id} href={`/c/${slug}/tasks/${summary.identifier}`} className="font-mono text-[12px] text-muted-foreground hover:underline">
            {summary.identifier}
          </Link>
        ))}
        <div className="flex-1" />
        {decision.actions.map((action, index) =>
          // The answer to a question lives on its card, on the task: a second form here would be a second answer surface.
          action === "answer" && answerHref ? (
            <Button key={action} variant="outline" size="sm" asChild>
              <Link href={answerHref}>{t(`action.${action}`)}</Link>
            </Button>
          ) : // An account is connected on the Connectors page, which is where the product already does it. The row
          // takes the operator there rather than growing a second connector flow inside a list item. The account
          // text goes with it as the browse filter, so the page opens on the matches and not on fifteen hundred
          // entries — the same link the Chief's own access card builds.
          action === "connect" && decision.kind === "access_request" ? (
            <Button key={action} variant={index === 0 ? "default" : "outline"} size="sm" asChild>
              <Link href={`/c/${slug}/connectors?section=browse&q=${encodeURIComponent(decision.request.account)}`}>{t(`action.${action}`)}</Link>
            </Button>
          ) : action === "connect" ? (
            <Button key={action} variant={index === 0 ? "default" : "outline"} size="sm" asChild>
              <Link href={`/c/${slug}/connectors`}>{t(`action.${action}`)}</Link>
            </Button>
          ) : (
            <Button
              key={action}
              variant={action === "request_revision" ? "ghost" : index === 0 ? "default" : "outline"}
              size="sm"
              disabled={pending || (action === "request_revision" && changes !== null)}
              onClick={() => run(action)}
            >
              {/* The budget card names the amount on its raise button; the inbox says the same words for the same request.
                  A warning resumes nothing, so its raise button says only what it does. */}
              {decision.kind === "budget_incident" && action === "raise_budget"
                ? tb(decision.incident.thresholdKind === "warn" ? "raiseLimitTo" : "raiseTo", { amount: formatMoney(decision.incident.suggestedAmountCents) })
                : t(`action.${action}`)}
            </Button>
          ),
        )}
      </div>
    </li>
  );
}
