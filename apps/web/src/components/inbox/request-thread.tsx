"use client";

import { agentLabel } from "./agent-label";
import { useAgents } from "@/lib/api/agents";
import { CustomRequestSetup } from "../connectors/access-requests-list";
import { createPortal } from "react-dom";
import { CornerUpLeft, Link2 } from "lucide-react";
import { ReviewActions, useReviewFeedback } from "./review-feedback";
import type { ReviewEditorActions } from "@/components/review/inline-document-review";
import { ThreadMessage } from "./thread-message";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  reviewDecisionLabel, reviewDestination, ApprovePayload, CheckboxPayload, ConfirmationPayload, ItemVerdictsPayload, QuestionsPayload, SuggestedTasksPayload,
  RequestThreadMutationResult, ReviewPreviewUrl,
  type AccessRequest, type FeedbackItem, type MailboxRow, type RequestThreadAction, type RequestThreadAttachment, type RequestThreadDetail, type RequestThreadMessage, type RequestReplyIntent,
} from "@hindsightai/shared";
import { Button, Textarea } from "@hindsightai/ui";
import { useWorkProduct } from "@/lib/api/work-products";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { DocumentReviewSession, ReviewDiscoveryStatus, useDocumentReviewSession } from "@/components/review/document-review-session";
import { Markdown } from "@/components/markdown";
import { CardSkeleton } from "@/components/page-skeleton";
import { InteractionCard } from "@/components/tasks/interaction-card";
import { RequestSubject } from "@/components/tasks/request-subject";
import { RequestFile } from "@/components/tasks/request-files";
import { AttachmentPlayer } from "@/components/tasks/task-attachments";
import { DocumentReader, SharedDocumentCard } from "./document-reader";
import { workProductPath } from "@/components/work-products/part-of-chip";
import { Link } from "@/i18n/navigation";
import { apiFetch, isApiError } from "@/lib/api/client";
import { conversationPath, useConversation } from "@/lib/api/mailbox";
import { useCan, useMe } from "@/lib/api/me";
import { useTask } from "@/lib/api/tasks";
import { BrowserRequest, MailConnection, MailDecision } from "./mail-decision";

type Act = (action: string, input?: Record<string, unknown>) => void;

function readerKey(message: RequestThreadMessage) {
  return [message.id, message.review?.revisionId ?? message.document?.decisionVersion].join("/");
}

function primaryMaterial(message: RequestThreadMessage) {
  const review = message.review;
  return review?.ownerView?.primary ?? (review?.material === "preview" ? "preview" : review?.assetId ? "asset" : "document");
}

function ApprovedDelivery({ id, revision, fallback }: { id: string; revision: string; fallback: string }) {
  const company = useCompany();
  const item = useWorkProduct(company.id, id).data;
  const t = useTranslations("workProduct.receipt");
  const outcome = item?.outcome;
  if (!outcome || item?.stopReason || outcome.delivery?.operation !== "manual_handoff" || outcome.delivery.actor !== "owner" ||
    item?.deliverable?.revisions[0]?.id !== revision || item.deliveryDecision?.revisionId !== revision) return <p role="status">{fallback}</p>;
  if (outcome.status === "authorized") return <p role="status">{t("preparing")}</p>;
  if (outcome.revisionId === revision && outcome.canConfirmPublication) return <p role="status">{t("share")}</p>;
  if (outcome.revisionId === revision && outcome.status === "published") return <p role="status">{t("saved")}</p>;
  return <p role="status">{fallback}</p>;
}

export function RequestThread({ id, rows, returnTo, access, feedback, feedbackItems, embedded, messageId, controlsHost, pinned }: {
  pinned?: { attempt: string; revision: string | null };
  feedbackItems?: readonly FeedbackItem[] | undefined;
  controlsHost?: HTMLDivElement | null | undefined;
  messageId?: string | undefined;
  embedded?: boolean;
  id: string;
  rows: readonly MailboxRow[];
  returnTo: string;
  access?: AccessRequest | undefined;
  feedback?: FeedbackItem | undefined;
}) {
  const company = useCompany();
  const viewer = useMe();
  const agents = useAgents(company.id);
  const conversation = useConversation(company.id, id);
  const t = useTranslations("mailbox");
  const detail = useMemo(() => {
    if (conversation.data?.kind !== "request") return null;
    const source = conversation.data;
    const byId = new Map(agents.data?.map(agent => [agent.id, agent]));
    return {
      ...source,
      ownerRole: source.ownerAgentId && source.ownerRole ? agentLabel(byId.get(source.ownerAgentId), source.ownerRole) : source.ownerRole,
      messages: source.messages.map(message => message.sender.kind === "agent"
        ? { ...message, sender: { ...message.sender, role: agentLabel(byId.get(message.sender.id), message.sender.role) } }
        : message),
    };
  }, [conversation.data, agents.data]);
  if (conversation.isPending) return <CardSkeleton />;
  if (conversation.error) return <ErrorState error={conversation.error} onRetry={() => void conversation.refetch()} />;
  if (!detail) return null;
  const target = pinned && detail.messages.find(message => message.attempt?.id === pinned.attempt);
  const last = detail.messages.at(-1);
  const decision = !detail.currentAttemptId && last?.receipt && ["approval", "refusal"].includes(last.receipt.kind) ? last : null;
  const reviewed = decision && detail.messages.find(turn => turn.attempt?.id === decision.receipt?.attemptId);
  const title = reviewed?.review?.title || reviewed?.document?.title || decision?.document?.title;
  const receiptTitle = title ? t(decision?.receipt?.kind === "approval" ? "approvedItem" : "declinedItem", { title }) : decision?.body.split("\n")[0];
  const approved = reviewed?.attempt?.status === "accepted" && decision?.receipt?.kind === "approval" &&
    reviewed.review?.ownerView?.primary === "document" && reviewed.review.revisionId === decision.receipt.revisionId
    ? reviewed.review : null;
  const approvedLink = approved && <Link className="text-primary underline" href={workProductPath(company.slug, approved.workProductId) + `?revision=${approved.revisionId}`}>
    {t("openApprovedVersion", { number: approved.revisionNumber })}
  </Link>;
  if (pinned && approved && target === reviewed && pinned.revision === approved.revisionId) {
    return <div className="grid justify-items-start gap-3">
      <h2 className="text-xl font-semibold">{receiptTitle}</h2>
      <ApprovedDelivery id={approved.workProductId} revision={approved.revisionId} fallback={decision?.body ?? ""} />
      {approvedLink}
    </div>;
  }
  if (pinned && target && !detail.currentAttemptId && detail.waitingReason === "feedback" &&
    last?.receipt?.kind === "feedback" && last.receipt.attemptId === pinned.attempt &&
    pinned.revision && last.receipt.revisionId === pinned.revision && target.review?.revisionId === pinned.revision) {
    return <div className="grid justify-items-start gap-3">
      <p role="status">{t("feedbackDelivered", { role: detail.ownerRole || t("agentSender") })}</p>
      <p className="whitespace-pre-wrap break-words">{last.body}</p>
      <Link className="text-primary underline" href={returnTo}>{t("openConversation")}</Link>
    </div>;
  }
  if (pinned && (!target || detail.currentAttemptId !== pinned.attempt ||
    (pinned.revision && pinned.revision !== (target.review?.revisionId ?? target.document?.revisionId)))) {
    return <div className="grid justify-items-start gap-3">
      <p role="status">{target?.attempt?.outcome ? t("requestOutcome", { outcome: target.attempt.outcome, fallback: target.attempt.outcome.replaceAll("_", " ") }) : t("linkedReviewChanged")}</p>
      <Link className="text-primary underline" href={returnTo}>{t("openConversation")}</Link>
    </div>;
  }
  const source = detail.source;
  const invitation = feedback ?? feedbackItems?.find(item => source?.kind === "interaction" && item.id === source.id);
  return <>
    {!embedded && !pinned && <h2 className="text-balance text-xl font-semibold leading-tight tracking-tight sm:text-2xl">{receiptTitle || detail.subject}</h2>}
    {!pinned && approvedLink}
    <RequestReadingPane linkedApprovalId={!pinned && approved ? reviewed?.id : undefined} key={`${company.id}/${viewer.data?.user.id ?? ""}/${target?.id ?? id}`} initialReader={target && (!detail.supportsReviewFeedback || primaryMaterial(target) === "document") && (target.review?.markdown || target.document) ? readerKey(target) : null} embedded={!!embedded} controlsHost={controlsHost} thread={detail} rows={rows} returnTo={returnTo} access={access} feedback={invitation} messageId={messageId} />
  </>;
}

function ThreadFile({ file, label }: { file: RequestThreadAttachment; label: string }) {
  const t = useTranslations("mailbox");
  const [unavailable, setUnavailable] = useState(false);
  if (!/^(audio|video|image)\//.test(file.contentType)) {
    return <a href={file.contentUrl} download className="justify-self-start text-sm text-primary underline">{label}</a>;
  }
  return (
    <div onErrorCapture={() => setUnavailable(true)}>
      {unavailable ? <p className="text-sm text-muted-foreground">{t("evidenceUnavailable")}</p> : (
        <AttachmentPlayer asset={{ url: file.contentUrl, filename: file.filename, contentType: file.contentType }} label={label} alt={label} />
      )}
    </div>
  );
}

function RequestReadingPane({ linkedApprovalId, thread, rows, returnTo, access, feedback, embedded: nested, messageId, controlsHost, initialReader }: {
  linkedApprovalId?: string | undefined;
  initialReader: string | null;
  controlsHost?: HTMLDivElement | null | undefined;
  messageId?: string | undefined;
  embedded: boolean;
  thread: RequestThreadDetail;
  rows: readonly MailboxRow[];
  returnTo: string;
  access?: AccessRequest | undefined;
  feedback?: FeedbackItem | undefined;
}) {
  const t = useTranslations("mailbox");
  const subjectText = useTranslations("interactions.subject");
  const company = useCompany();
  const cache = useQueryClient();
  const base = conversationPath(company.id, thread.id);
  const last = thread.messages.at(-1)?.id;
  const read = useRef<string | undefined>(undefined);
  const viewer = useMe();
  const boss = viewer.data?.user.id;
  const canWrite = useCan(company.id, "tasks:write");
  const canAnswer = useCan(company.id, "decisions:answer");
  const decisionThread = !!(thread.currentAttemptId || thread.waitingReason);
  const canReply = !thread.expiredFeedback && canWrite && (!nested || decisionThread) && (!decisionThread || canAnswer);
  const task = useTask(company.id, thread.sourceTaskId ?? "", { enabled: !!thread.sourceTaskId });
  const sourceIdentifier = thread.originTaskIdentifier ?? task.data?.identifier;
  const draftKey = boss ? `request-draft:${company.id}:${boss}:${thread.id}` : null;
  const [readerSession, setReaderSession] = useState<{ key: string } | null>(() => initialReader ? { key: initialReader } : null);
  const reader = readerSession?.key ?? null;
  const setReader = (key: string | null) => setReaderSession(key === null ? null : { key });
  const [intent, setIntent] = useState<RequestReplyIntent>("reply");
  const [composing, setComposing] = useState(false);
  const [body, setBody] = useState("");
  const [draftAttempt, setDraftAttempt] = useState<string | null>(null);
  const [deliveryKey, setDeliveryKey] = useState(() => crypto.randomUUID());
  const actionDelivery = useRef<{ fingerprint: string; key: string } | null>(null);
  const refresh = () => cache.invalidateQueries({ queryKey: ["company", company.id] });
  useEffect(() => {
    if (!thread.unread || !last || read.current === last) return;
    read.current = last;
    void apiFetch(base + "/read", { method: "PUT", body: { messageId: last } })
      .then(() => cache.invalidateQueries({ queryKey: ["company", company.id, "mail-conversations"] }))
      .catch(() => { read.current = undefined; });
  }, [base, cache, company.id, last, thread.unread]);
  const store = (value: string, attempt: string | null, key = deliveryKey) => {
    setBody(value);
    setDraftAttempt(attempt);
    setDeliveryKey(key);
    if (draftKey) sessionStorage.setItem(draftKey, JSON.stringify({ body: value, intent, attempt, key }));
  };
  const reply = useMutation({
    mutationFn: (mode: RequestReplyIntent) => apiFetch(base + "/reply", {
      method: "POST", body: { body, deliveryKey, expectedAttemptId: draftAttempt, intent: mode }, schema: RequestThreadMutationResult,
    }),
    onError: (error) => { if (isApiError(error, "conflict")) return refresh(); },
    onMutate: () => readerSession,
    onSuccess: (_result, _variables, submittingReader) => {
      // A reply may finish after the user opens or reopens a document.
      setReaderSession((current) => current === submittingReader ? null : current);
      setComposing(false);
      setIntent("reply");
      setBody("");
      setDeliveryKey(crypto.randomUUID());
      if (draftKey) sessionStorage.removeItem(draftKey);
      return refresh();
    },
  });
  const dismiss = useMutation({
    mutationFn: () => apiFetch(`/companies/${company.id}/mailbox/feedback/${feedback?.id}`, { method: "POST", body: { body: null } }),
    onSuccess: refresh,
    onError: (error) => { if (isApiError(error, "conflict")) return refresh(); },
  });
  const decision = useMutation({
    mutationFn: ({ action, input }: { action: string; input?: Record<string, unknown> }) => {
      const fingerprint = JSON.stringify([thread.currentAttemptId, action, input]);
      if (actionDelivery.current?.fingerprint !== fingerprint) actionDelivery.current = { fingerprint, key: crypto.randomUUID() };
      return apiFetch(base + "/act", {
        method: "POST", body: { attemptId: thread.currentAttemptId, deliveryKey: actionDelivery.current.key, action, input },
        schema: RequestThreadMutationResult,
      });
    },
    onSuccess: () => { setReader(null); return refresh(); },
    onError: (error) => { if (isApiError(error, "conflict")) return refresh(); },
  });
  const act: Act = (action, input) => decision.mutate(input ? { action, input } : { action });
  const source = thread.source;
  const sourceKey = source?.kind === "interaction" ? `question:${source.id}` : source ? `${source.kind}:${source.id}` : null;
  const row = rows.find((item) => item.key === sourceKey);
  const ask = source?.kind === "access_request" ? (access?.id === source.id ? access : rows.find((item) => item.access?.id === source.id)?.access) : null;
  const live = thread.currentAttemptId ? thread.actions : [];
  const sourceAction = live.some((action) => action.mode === "source");
  const setup = thread.interaction?.payload.setup === true;
  const canSkipConnection = setup && thread.interaction?.payload.optional === true && !sourceAction && live.some((action) => action.key === "reject");
  const slot = setup && task.data?.setupSlotKey;
  const approval = thread.interaction?.kind === "approve" ? thread.interaction : null;
  const busy = reply.isPending || decision.isPending || dismiss.isPending;
  const stale = !!body.trim() && draftAttempt !== thread.currentAttemptId;
  const recipient = thread.ownerRole ?? thread.messages.findLast((message) => message.sender.kind === "agent" && message.sender.id === thread.ownerAgentId)?.sender.role;
  const scope = (file: RequestThreadAttachment): RequestThreadAttachment => ({
    ...file, contentUrl: `/api/v1${base}/attachments/${file.id}/content`,
  });
  const activeMessage = thread.messages.find((message) => message.attempt?.id === thread.currentAttemptId);
  // On opening a long thread, keep the current request in view. Leave the
  // outer page, pinned reviews, embedded messages and subsequent updates alone.
  const historyList = useRef<HTMLOListElement>(null);
  const openedThread = useRef<string | null>(null);
  useLayoutEffect(() => {
    const list = historyList.current;
    const pane = list?.closest<HTMLElement>("[data-inbox-pane]");
    if (!list || !pane || nested || initialReader || messageId || openedThread.current === thread.id) return;
    openedThread.current = thread.id;
    const index = activeMessage ? thread.messages.indexOf(activeMessage) : -1;
    if (index < 1 || pane.scrollHeight <= pane.clientHeight) return;
    const target = list.children[index];
    if (target) pane.scrollTop += target.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12;
  }, [thread.id, thread.messages, activeMessage, nested, initialReader, messageId]);
  const options = thread.interaction?.kind === "questions"
    ? QuestionsPayload.safeParse(thread.interaction.payload).data?.questions.flatMap((question) => question.options)
    : thread.interaction?.kind === "checkbox_confirmation" ? CheckboxPayload.safeParse(thread.interaction.payload).data?.options : undefined;
  const inlineOptions = new Set(options?.map((option) => option.artifactId));
  const fileFor = (artifactId: string) => {
    const example = activeMessage?.examples?.find((item) => item.artifactId === artifactId);
    const file = activeMessage?.attachments.find(({ id }) => id === example?.attachmentId);
    return file ? scope(file) : undefined;
  };

  const payload = approval ? ApprovePayload.safeParse(approval.payload).data : undefined;
  // Older servers expose an embedded document only on the active interaction.
  const embedded = payload?.subject?.kind === "document" ? payload.subject : null;
  const discovery = useDocumentReviewSession(company.id, approval);
  const session = discovery.session;
  const pinnedRevision = activeMessage?.review?.revisionId ?? activeMessage?.document?.revisionId;
  const matchesText = session && (pinnedRevision
    ? session.target.revisionId === pinnedRevision
    : embedded && (!embedded.documentId || embedded.documentId === session.target.documentId) && embedded.body === session.target.body);
  const currentReview = matchesText && activeMessage && session.target.attemptId === thread.currentAttemptId ? session : null;
  // Keep an open review visible when a background refresh closes or replaces the attempt.
  const [openedReview, setOpenedReview] = useState<{ key: string; session: NonNullable<typeof session> } | null>(null);
  const activeKey = activeMessage ? readerKey(activeMessage) : null;
  useEffect(() => {
    if (!reader) {
      setOpenedReview(null);
    } else if (reader === activeKey && currentReview && openedReview?.key !== reader) {
      setOpenedReview({ key: reader, session: currentReview });
    }
  }, [reader, activeKey, currentReview, openedReview]);
  const hasDocument = !!activeMessage && activeMessage.review?.material !== "preview" && !!(activeMessage.review?.markdown?.trim() || activeMessage.document?.revisionId || activeMessage.document?.body.trim() || embedded?.body.trim());
  const readerChanged = reader !== null && !thread.messages.some((message) => readerKey(message) === reader);
  const reviewing = (approval || activeMessage?.review) && !setup && payload?.effect?.kind !== "run_tool_call" && !sourceAction && live.some(action => action.key === "approve" || (approval && action.key === "accept"));
  const pinnedReview = reviewing && hasDocument && activeMessage?.review?.markdown?.trim() ? activeMessage.review : null;
  const approvalAction = live.find(action => action.key === "approve" || action.key === "accept");
  const workReview = !!thread.supportsReviewFeedback && thread.currentAttemptId && activeMessage && !setup && !sourceAction &&
    (activeMessage.review || activeMessage.document || embedded || payload?.subject?.kind === "plan" || (approval && (!payload?.effect || ["complete_task", "send_out"].includes(payload.effect.kind)))) &&
    payload?.effect?.kind !== "run_tool_call" && (approvalAction || !canAnswer) && (!thread.interaction || approval);
  useEffect(() => {
    if (!draftKey || workReview) return;
    const stored = sessionStorage.getItem(draftKey);
    if (!stored) return;
    try {
      const draft = JSON.parse(stored) as { body: string; intent?: RequestReplyIntent; attempt: string | null; key: ReturnType<typeof crypto.randomUUID> };
      setBody(draft.body);
      setIntent(draft.intent ?? "reply");
      setDraftAttempt(draft.attempt);
      setDeliveryKey(draft.key);
    } catch {
      sessionStorage.removeItem(draftKey);
    }
  }, [draftKey, workReview]);
  const reviewFeedback = useReviewFeedback(`${company.id}:${boss ?? ""}:${thread.id}`, base, refresh,
    () => setReaderSession(current => current === readerSession ? null : current), workReview ? thread.messages : undefined);
  const reviewedRevision = pinnedRevision ?? currentReview?.target.revisionId ?? payload?.artifactRevisionId ?? payload?.reviewedDocument?.revisionId ?? payload?.revisionId ?? null;
  const ordinaryLabel = recipient ? t("replyToRole", { role: recipient }) : t("reply");
  const labelFor = (mode: RequestReplyIntent) => mode === "request_changes" ? t("requestChanges") : mode === "question" ? t("askAboutDocument") : ordinaryLabel;
  const replyLabel = labelFor(intent);
  const choiceQuestion = !!options?.length && !sourceAction && live.some(action => action.key === "respond");
  const writing = !!thread.ownerAgentId && canReply && (composing || !!body);
  const decisionLabel = payload && reviewDecisionLabel(payload);
  const destination = payload?.effect?.kind === "send_out" ? payload.effect.scope : null;
  const destinationLabel = destination ? reviewDestination(destination) : undefined;
  const decisionSubject = activeMessage?.review?.title ?? payload?.reviewedDocument?.title ??
    (payload?.subject?.kind === "document" ? payload.subject.title : payload?.subject?.kind === "task_action" ? payload.subject.taskTitle : null);
  const returnedTerms = payload?.decisionTermsMessageId && thread.messages.find(message => message.id === payload.decisionTermsMessageId);
  const heading = decisionLabel ? [decisionLabel, decisionSubject ?? (returnedTerms ? payload?.title : null), destinationLabel].filter(Boolean).join(" · ") : thread.subject;
  const reviewNotice = session && !currentReview ? <p role="alert">{t("documentChanged")}</p>
    : discovery.status !== "ineligible" && !currentReview ? <ReviewDiscoveryStatus discovery={discovery} /> : null;
  // Only plain approvals share the inline reply field.
  // Reviews with a version, source forms and document readers own their controls.
  const simpleApproval = reviewing && !workReview && !hasDocument && !activeMessage?.review &&
    !reviewNotice && live.every(action => action.key === "approve" || action.key === "refuse") && live.some(action => action.key === "approve");
  const settled = !thread.currentAttemptId && !!thread.messages.at(-1)?.receipt;
  const inlineReply = simpleApproval && intent === "reply";
  const composer = thread.ownerAgentId && canReply ? (
    <form className="mt-1 grid gap-2 rounded-lg border border-border bg-background px-3 py-3 focus-within:border-ring" onSubmit={(event) => {
      event.preventDefault();
      if (stale || !body.trim() || busy || !boss || !canReply) return;
      if (!inlineReply) reply.mutate(intent);
    }}>
      <label className={inlineReply ? "sr-only" : "inline-flex items-center gap-2 text-xs font-medium text-muted-foreground"} htmlFor={`request-reply-${thread.id}`}><CornerUpLeft aria-hidden className="size-3.5" />{replyLabel}</label>
      {!inlineReply && reviewing && intent === "reply" && !stale && <p className="text-sm text-muted-foreground">{t("replyWithoutApproval", { role: recipient || t("agentSender") })}</p>}
      <Textarea placeholder={inlineReply ? t("approvalReplyPlaceholder", { role: recipient || t("agentSender") }) : undefined} autoFocus={composing} id={`request-reply-${thread.id}`} value={body} maxLength={4000} rows={2} className="min-h-12 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0" disabled={reply.isPending} onChange={(event) => store(
        event.target.value, body.trim() ? draftAttempt : thread.currentAttemptId,
        reply.isError ? crypto.randomUUID() : deliveryKey,
      )} />
      {reply.error && <p role="alert">{reply.error.message}</p>}
      {stale && (
        <div className="grid gap-2 text-sm">
          <p role="status">{t("requestChanged")}</p>
          <Button type="button" variant="outline" className="justify-self-start" disabled={busy} onClick={() => {
            store(body, thread.currentAttemptId, crypto.randomUUID());
            reply.reset();
          }}>{t("keepReply")}</Button>
        </div>
      )}
      {inlineReply && writing && !stale && <p className="text-sm text-muted-foreground">{t("approvalReplyEffect")}</p>}
      {(!inlineReply || writing) && <div className="flex flex-wrap items-center justify-end gap-2">
        {(hasDocument || reviewing || choiceQuestion || settled) && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => {
          setComposing(false);
          setIntent("reply");
          setBody("");
          setDeliveryKey(crypto.randomUUID());
          if (draftKey) sessionStorage.removeItem(draftKey);
          reply.reset();
        }}>{t("cancelReply")}</Button>}
        {inlineReply ? <>
          <Button type="button" size="sm" variant="outline" disabled={!boss || busy || stale || !body.trim()} onClick={() => reply.mutate("question")}>{t("askAboutDocument")}</Button>
          <Button type="button" size="sm" disabled={!boss || busy || stale || !body.trim()} onClick={() => reply.mutate("request_changes")}>{t("requestChanges")}</Button>
        </> : <Button size="sm" disabled={!boss || busy || stale || !body.trim()}>{t(reply.isPending ? "sending" : "sendReply")}</Button>}
      </div>}
    </form>
  ) : !nested && !thread.expiredFeedback && !viewer.isPending && <p className="text-sm text-muted-foreground">{t(thread.ownerAgentId ? "replyPermissionRequired" : "replyUnavailable")}</p>;
  const startReply = (mode: RequestReplyIntent) => {
    setIntent(mode);
    setComposing(true);
  };
  const goalApproval = payload?.effect?.kind === "change_north_star" && payload.subject?.kind === "north_star";
  const showReplyOptions = (hasDocument || reviewing || settled) && thread.ownerAgentId && canReply && !composing && !body;
  const replyControl = showReplyOptions
    ? <div className="flex flex-wrap items-center gap-2">
        {reviewing && !currentReview && (!pinnedReview || reader === activeKey) && <><Button variant="outline" disabled={busy} onClick={() => startReply("request_changes")}>{labelFor("request_changes")}</Button>
          <Button variant="outline" disabled={busy} onClick={() => startReply("question")}>{labelFor("question")}</Button></>}
        <Button type="button" variant="ghost" disabled={busy} onClick={() => startReply("reply")}><CornerUpLeft aria-hidden className="size-4" />{ordinaryLabel}</Button>
      </div>
    : composer;
  const optionalDocumentQuestion = hasDocument && thread.interaction?.kind === "questions" && live.some((action) => action.key === "respond" && action.optional);
  const other = choiceQuestion && thread.ownerAgentId && canReply
    ? <Button type="button" variant="outline" disabled={busy} onClick={() => setComposing(true)}>{t("otherReply")}</Button>
    : null;
  const decisionControls = reviewNotice ?? ((!optionalDocumentQuestion || choiceQuestion) && !sourceAction && live.length > 0 && <RequestChoices key={thread.currentAttemptId} thread={thread} actions={live} busy={busy || (hasDocument && readerChanged)} act={act} fileFor={fileFor} hideAccept={setup && (!task.data || !!slot)} documentReview={hasDocument} other={other} />);
  const decisionError = (decision.error || dismiss.error) && <p role="alert">{(decision.error ?? dismiss.error)?.message}</p>;
  const questionControls = <><div hidden={writing} className={writing ? undefined : "grid gap-3"}>{decisionControls}</div>{writing && composer}</>;
  const documentFooter = currentReview && activeMessage ? replyControl : <div className="grid gap-2">
    {choiceQuestion ? questionControls : <div className="flex flex-wrap items-center gap-2 [&_form]:w-full">{!writing && decisionControls}{replyControl}</div>}
    {decisionError}
  </div>;
  const renderReviewActions = (editor?: ReviewEditorActions) => {
    if (!activeMessage || !thread.currentAttemptId) return null;
    const review = activeMessage.review;
    const actionLabel = payload?.effect?.kind === "accept_plan" ? t("approvePlan") : (destination && decisionLabel) || review?.authorizationLabel || currentReview?.target.authorizationLabel || decisionLabel || approvalAction?.label || t("approveDocument");
    const missingEvidence = !!review && review.material !== "preview" && (review.assetId || primaryMaterial(activeMessage) === "asset") &&
      !activeMessage.attachments.some(file => !!review.assetId && file.assetId === review.assetId);
    const discoveryPending = discovery.status !== "ineligible" && discovery.status !== "ready";
    const approve = () => {
      if (editor) return editor.approve();
      if (approvalAction) act(approvalAction.key, review ? { shownRevision: review.revisionId } :
        activeMessage.document?.decisionVersion ? { shownDocument: activeMessage.document.decisionVersion } : undefined);
    };
    return <ReviewActions feedback={reviewFeedback} editor={editor} role={recipient || t("agentSender")}
      attempt={thread.currentAttemptId} revision={reviewedRevision} shownDocument={reviewedRevision ? undefined : activeMessage.document?.decisionVersion} version={review?.revisionNumber ?? currentReview?.target.revisionNumber ?? activeMessage.document?.revisionNumber} label={actionLabel} destination={destinationLabel}
      disabled={busy || readerChanged || discoveryPending || !!(session && !currentReview)}
      approvalDisabled={!!missingEvidence} canApprove={!!boss && canAnswer && !!approvalAction} canSend={!!boss && !!thread.ownerAgentId && canReply}
      approve={approve} error={decision.error?.message} />;
  };
  const ownerActions = currentReview ? <DocumentReviewSession session={currentReview} slug={company.slug} renderActions={renderReviewActions} actionsOnly /> : renderReviewActions();
  const showControls = !messageId || messageId === (workReview ? activeMessage?.id : last);
  const details = discovery.status === "ineligible" && approval && !activeMessage?.review && !(hasDocument && !payload?.effect)
    ? <InteractionCard interaction={approval} companyId={company.id} hideDocumentSubject={hasDocument && !sourceAction} threadMode={sourceAction ? "native" : "details"} />
    : null;
  // Keep the full notice in history and in views where the matching decision isn't shown.
  const inlineProposal = showControls && !workReview && thread.currentAttemptId && live.length > 0 && details &&
    approval?.status === "pending" && activeMessage?.attempt?.status === "open" && !activeMessage.receipt &&
    (!messageId || activeMessage.id === messageId) &&
    goalApproval;
  const approvalRow = simpleApproval && <div className="grid gap-2">
    {composer}
    {!writing && decisionControls}
  </div>;
  const reviewInReader = activeMessage?.review?.markdown?.trim() && !activeMessage.review.assetId &&
    activeMessage.review.material !== "preview" && primaryMaterial(activeMessage) === "document";
  const controls = showControls && <>
      {thread.waitingReason && <p role="status" className="text-sm font-medium">{t(thread.waitingReason === "feedback" ? "feedbackDelivered" : thread.waitingReason === "request_changes" ? "waitingForChanges" : "waitingForReply", { role: recipient || t("agentSender") })}</p>}
      {!workReview && thread.currentAttemptId && !currentReview && !pinnedReview && (nested || decisionLabel) && <h3 className="font-medium">{heading}</h3>}
      {thread.currentAttemptId && returnedTerms && <Markdown slug={company.slug}>{returnedTerms.body}</Markdown>}
      {!workReview && thread.currentAttemptId && !!live.length && (
        <div key={thread.currentAttemptId} className="grid gap-3">
          {sourceAction && ask && !ask.verifying && (!ask.expectedAttemptId || ask.expectedAttemptId === thread.currentAttemptId) && <BrowserRequest ask={{ ...ask, requestThreadId: thread.id, expectedAttemptId: thread.currentAttemptId }} returnTo={returnTo} />}
          {!inlineProposal && details}
          {slot && task.data && canAnswer && !ask && <MailConnection taskId={task.data.id} hideSkip={canSkipConnection} />}
          {sourceAction && !ask && !thread.interaction && row && <MailDecision row={row} inThread />}
          {!hasDocument && (choiceQuestion ? questionControls : simpleApproval ? approvalRow : decisionControls)}
        </div>
      )}
      {!workReview && feedback && !feedback.outcome && !feedback.personalOutcome && !choiceQuestion && !canSkipConnection && (
        <Button variant="outline" className="justify-self-start" disabled={busy || !canAnswer} onClick={() => dismiss.mutate()}>{t("dismiss")}</Button>
      )}
      {!workReview && !hasDocument && decisionError}
      {access?.verificationBlocked && <p role="status" className="text-sm text-muted-foreground">{t("verificationBlocked")}</p>}
      {!access?.verificationBlocked && access?.replyReceived && <p role="status" className="text-sm text-muted-foreground">{t("accessReplyReceived")}</p>}
      {!access?.verificationBlocked && access?.verifying && <p className="text-sm text-muted-foreground">{t("verifyingAccess")}</p>}
      {access?.replyReceived && access.identity === "hindsight" && <CustomRequestSetup companyId={company.id} request={access} />}
      {readerChanged && <div className="grid justify-items-start gap-2">
        <p role="status" className="text-sm text-muted-foreground">{t("documentChanged")}</p>
        {workReview && <Button type="button" variant="outline" size="sm" onClick={() => setReader(hasDocument ? activeKey : null)}>{t("reviewCurrentVersion")}</Button>}
      </div>}
      {workReview && (!reader || readerChanged) && <>{reviewNotice}{!reviewInReader && ownerActions}
        {!canAnswer && !viewer.isPending && <p className="text-sm text-muted-foreground">{t("replyPermissionRequired")}</p>}</>}
      {!workReview && !simpleApproval && (!reader || readerChanged) && (hasDocument && !pinnedReview ? documentFooter : !choiceQuestion && replyControl)}
  </>;
  return (
    <>
      {sourceIdentifier && (!messageId || thread.messages[0]?.id === messageId) && (
        <Link className="inline-flex items-center gap-1.5 justify-self-start text-xs text-muted-foreground hover:text-primary hover:underline" href={`/c/${company.slug}/tasks/${sourceIdentifier}`}>
          <Link2 aria-hidden className="size-3.5" />{t("sourceTask")} · {sourceIdentifier}
        </Link>
      )}
      {thread.expiredFeedback && (!messageId || messageId === last) && (
        <p role="status" className="text-sm text-muted-foreground">{t("expiredQuestion", { reason: feedback?.outcome ?? t("feedbackEnded") })}</p>
      )}
      <ol ref={historyList} className="min-w-0 border-y border-border">
        {thread.messages.filter(m => !messageId || m.id === messageId).map((message) => {
          const key = readerKey(message);
          const editable = activeMessage?.id === message.id ? currentReview : null;
          const snapshot = reader === key && openedReview?.key === key && canAnswer && openedReview.session.userId === boss ? openedReview.session : null;
          const shownReview = editable ?? snapshot;
          const review = message.review;
          const receipt = message.receipt;
          const original = !messageId && receipt?.kind === "approval" && message.document?.revisionId
            ? thread.messages.find(turn => turn.attempt?.id === receipt.attemptId)
            : undefined;
          const alreadyShown = original && original.review?.material !== "preview"
            && (original.review?.revisionId ?? original.document?.revisionId) === message.document?.revisionId
            && (original.review?.markdown || original.document?.body) === message.document?.body;
          const document = alreadyShown ? null : message.document ?? (message.id === activeMessage?.id ? embedded : null);
          const text = review?.material === "preview" ? null : review?.markdown || document?.body;
          const primaryVersion = editable?.target.revisionNumber ?? (activeMessage?.id === message.id ? pinnedReview?.revisionNumber : undefined);
          const title = document?.title ?? review?.title ?? thread.subject;
          const shared = message.sharedDocument;
          const sameDocument = shared && text?.trim() && shared.title.trim() === title.trim() && shared.body.trim() === text.trim();
          const preview = ReviewPreviewUrl.safeParse(review?.previewUrl).data;
          const ownerView = review?.ownerView;
          const primary = primaryMaterial(message);
          const evidenceReader = !!thread.supportsReviewFeedback && primary !== "document";
          const files = (review?.material === "preview" ? [] : message.attachments).map(scope);
          const inline = message.id === activeMessage?.id && !sourceAction && !!live.length
            ? message.examples?.filter((example) => inlineOptions.has(example.artifactId)) ?? []
            : [];
          const renderFile = (file: RequestThreadAttachment) => (
            <ThreadFile key={file.id} file={file} label={message.examples?.find((example) => example.attachmentId === file.id)?.label || file.filename || t("attachment")} />
          );
          const visibleFiles = files.filter(file => !inline.some(example => example.attachmentId === file.id));
          const primaryFiles = thread.supportsReviewFeedback && review ? visibleFiles.filter(file => primary === "asset" && file.assetId === review.assetId) : visibleFiles;
          const otherFiles = visibleFiles.filter(file => !primaryFiles.includes(file));
          const acceptedPlan = message.attempt?.status === "accepted" && message.acceptedSubject?.kind === "plan" &&
            message.acceptedSubject.body === text && !!document;
          const planFirst = !evidenceReader && message === activeMessage && message.sender.kind === "system" &&
            payload?.effect?.kind === "accept_plan" && payload.subject?.kind === "plan" && text === payload.subject.body;
          // A long cover letter must not push the work or the review action out of view.
          const reviewFirst = !evidenceReader && primary === "document" && !!primaryVersion &&
            message === activeMessage && !!review && !!text;
          // The sender's advice belongs to this attempt. Keep it outside the
          // editable material and the authoritative delivery terms.
          const coverNote = message === activeMessage && destination && primaryVersion && message.review &&
            message.sender.kind === "agent" && message.body.trim() && message.body.trim() !== text?.trim() ? (
              <div className="mx-auto mb-6 max-w-[68ch] break-words border-b border-border pb-6">
                <p className="mb-2 text-sm font-semibold">{message.sender.role}</p>
                <Markdown slug={company.slug} pinnedReviewMaterial={text} topHeading={3} className="gap-3 text-[15px] leading-6">{message.body}</Markdown>
              </div>
            ) : null;
          const documentCard = (text || (!alreadyShown && message.document?.revisionId)) && <DocumentReader title={title} messageText={message.body} coverNote={coverNote} inlinePlan={acceptedPlan || (activeMessage?.id === message.id && payload?.subject?.kind === "plan")} request={message === activeMessage && destination && primaryVersion ? (
                  destination.operation === "manual_handoff" && destination.actor === "owner"
                    ? t("manualReviewConsequence")
                    : [decisionLabel, destinationLabel].filter(Boolean).join(" · ")
                ) : !planFirst && !reviewFirst && message.review && message.body && message.sender.kind !== "user" ?
                  <Markdown slug={company.slug} pinnedReviewMaterial={text} topHeading={3}>{message.body}</Markdown> : null}
                reviewVersion={primaryVersion} reviewContext={primaryVersion ? destinationLabel : undefined} body={text ?? ""} preview={preview} version={review?.revisionNumber ?? message.document?.revisionNumber} documentType={document?.documentType} previousBody={document?.previousBody} slug={company.slug}
                open={reader === readerKey(message)} onOpenChange={(open) => setReader(open ? readerKey(message) : null)}
                wide={!!shownReview}
                footer={!shownReview && activeMessage?.id === message.id ? <>
                  {planFirst && <p className="max-w-[72ch] whitespace-pre-wrap break-words text-sm leading-5">{message.body}</p>}
                  {workReview ? ownerActions : documentFooter}
                </> :
                  !shownReview && thread.supportsReviewFeedback && reader === key && message.attempt && thread.currentAttemptId && key !== activeKey
                    ? <p role="status">{t("documentChanged")}</p> : null}>
                {shownReview ? <>
                  {!workReview && editable && reviewing && canReply && !body && <Button type="button" variant="outline" disabled={busy} className="mb-3" onClick={() => {
                    setReader(null);
                    startReply("question");
                  }}>{labelFor("question")}</Button>}
                  {discovery.status === "error" && <ReviewDiscoveryStatus discovery={discovery} />}
                  <DocumentReviewSession renderActions={thread.supportsReviewFeedback && !editable ? () => null : workReview ? renderReviewActions : undefined} session={shownReview} disabledReason={editable ? undefined : t("documentChanged")} slug={company.slug} onDone={() => setReader(null)} />
                </> : (activeMessage?.id === message.id && payload?.subject?.kind === "plan" &&
                  <RequestSubject inReader subject={payload.subject} tests={payload.effect?.kind === "accept_plan" ? payload.effect.tests : undefined} />)}
              </DocumentReader>;
          const requester = message.sender.kind === "system" && thread.ownerAgentId && thread.ownerRole &&
            (message.viaOwner || (message === activeMessage && approval?.requestedByAgentId === thread.ownerAgentId))
            ? thread.ownerRole : null;
          const byline = requester ? t("viaFlywheel", { role: requester }) :
            message.sender.kind === "user" && message.sender.id === boss ? t("you") : message.sender.role;
          return (
            <ThreadMessage key={message.id} kind={requester ? "agent" : message.sender.kind} sender={byline}
              agentId={requester ? thread.ownerAgentId : message.sender.id} team={message.sender.team} at={message.createdAt}>
              {(planFirst || reviewFirst) && documentCard}
              {acceptedPlan ? null : inlineProposal && message === activeMessage && payload?.subject?.kind === "north_star" ? <>
                <p className="text-[15px] leading-6">{t(payload.subject.current ? "replaceGoal" : "adoptGoal")}</p>
                {payload.effect?.kind === "change_north_star" && payload.effect.agentId === thread.ownerAgentId && recipient &&
                  (payload.effect.asks.length > 1 || approval.changesRequested > 0) &&
                  <p className="text-sm text-muted-foreground">{subjectText(approval.changesRequested > 0 ? "northStarChangedAfterNote" : "northStarChanged", { agent: recipient })}</p>}
                <RequestSubject subject={payload.subject} />
              </> : message.acceptedSubject && message.attempt?.status === "accepted" ? (
                <RequestSubject subject={message.acceptedSubject} />
              ) : thread.inactiveTaskNotice && message === thread.messages.at(-1) ? <p>{t("taskNoticeEnded")}</p> : message.receipt ? <p className="whitespace-pre-wrap break-words">{message.body}</p> :
                <Markdown slug={company.slug} pinnedReviewMaterial={message.attempt && message.sender.kind === "agent" ? text : null} topHeading={3} className="max-w-[62ch] text-pretty break-words text-[15px] leading-7">{message.body}</Markdown>}
              {workReview && message === activeMessage && !review && !hasDocument && payload?.subject &&
                <RequestSubject subject={payload.subject} tests={payload.effect?.kind === "accept_plan" ? payload.effect.tests : undefined} />}
              {primaryFiles.map(renderFile)}
              {ownerView?.primary === "selection" && <>
                {ownerView.sections?.map(section => <Markdown key={section.heading} slug={company.slug} topHeading={3}>{section.markdown}</Markdown>)}
                {!!ownerView.fields?.length && <dl className="grid gap-2">{ownerView.fields.map(field => <div key={field.name}><dt className="text-sm text-muted-foreground">{field.name}</dt><dd className="whitespace-pre-wrap break-words">{field.value}</dd></div>)}</dl>}
              </>}
              {review && (!reviewFirst || preview || review.assetId || !review.markdown) && (
                <div className="grid min-w-0 gap-3">
                  {linkedApprovalId !== message.id && <Link className="justify-self-start text-sm text-primary hover:underline" href={workProductPath(company.slug, review.workProductId) + `?revision=${review.revisionId}`}>
                    {t("deliverableVersion", { version: review.revisionNumber })}
                  </Link>}
                  {preview && (
                    <a href={preview} target="_blank" rel="noreferrer noopener" className="min-w-0 break-all text-sm text-primary hover:underline">
                      {t("openPreview")} · {preview}
                    </a>
                  )}
                  {((review.material !== "preview" && (review.assetId || primary === "asset") && !files.some((file) => !!review.assetId && file.assetId === review.assetId)) || (!review.assetId && !preview && !review.markdown)) && (
                    <p className="text-sm text-muted-foreground">{t("evidenceUnavailable")}</p>
                  )}
                </div>
              )}
              {!evidenceReader && !planFirst && !reviewFirst && documentCard}
              {(otherFiles.length > 0 || (evidenceReader && documentCard)) && <details className="text-sm">
                <summary className="cursor-pointer py-2 font-medium">{t("reviewEvidence")}</summary>
                {otherFiles.map(renderFile)}
                {evidenceReader && documentCard}
              </details>}
              {shared && !sameDocument && (review || document ? <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">{t("viewReference", { title: shared.title })}</summary>
                <Markdown slug={company.slug} className="mt-3 max-w-[70ch]">{shared.body}</Markdown>
              </details> : <SharedDocumentCard document={shared} slug={company.slug} />)}
              {message.attempt && !(thread.expiredFeedback && message.id === last) && message.attempt.status !== "open" && !thread.messages.some(turn => turn.receipt?.attemptId === message.attempt?.id) && (
                <p className="text-sm text-muted-foreground">{t("requestOutcome", { outcome: message.attempt.outcome ?? message.attempt.status, fallback: (message.attempt.outcome ?? message.attempt.status).replaceAll("_", " ") })}</p>
              )}
            </ThreadMessage>
          );
        })}
      </ol>
      {(!messageId || messageId === last) && (feedback?.personalOutcome ? <ThreadMessage kind="user" sender={t("you")} at={feedback.at}><p className="whitespace-pre-wrap">{feedback.answer ?? (feedback.personalOutcome === "dismissed" ? t("dismissedFeedback") : feedback.outcome)}</p></ThreadMessage> : feedback?.outcome && !thread.expiredFeedback ? <p className="text-sm text-muted-foreground">{feedback.outcome}</p> : null)}
      {nested ? controlsHost && createPortal(controls, controlsHost) : controls}
    </>
  );
}

function RequestChoices({ thread, actions, busy, act, fileFor, hideAccept, documentReview, other }: {
  thread: RequestThreadDetail; actions: RequestThreadAction[]; busy: boolean; act: Act;
  fileFor: (artifactId: string) => RequestThreadAttachment | undefined;
  hideAccept: boolean; documentReview: boolean; other: React.ReactNode;
}) {
  const t = useTranslations("mailbox");
  const { id: companyId } = useCompany();
  const canConfigure = useCan(companyId, "agents:configure");
  const interaction = thread.interaction;
  const payload = interaction?.payload;
  const questions = interaction?.kind === "questions" ? QuestionsPayload.safeParse(payload).data?.questions : undefined;
  const checklist = interaction?.kind === "checkbox_confirmation" ? CheckboxPayload.safeParse(payload).data : undefined;
  const approval = interaction?.kind === "approve" ? ApprovePayload.safeParse(payload).data : undefined;
  const decisionLabel = approval && reviewDecisionLabel(approval);
  const confirmation = interaction?.kind === "confirmation" ? ConfirmationPayload.safeParse(payload).data : undefined;
  const suggested = interaction?.kind === "suggested_tasks" ? SuggestedTasksPayload.safeParse(payload).data : undefined;
  const verdicts = interaction?.kind === "item_verdicts" ? ItemVerdictsPayload.safeParse(payload).data : undefined;
  const [checks, setChecks] = useState(() => checklist?.defaultSelectedOptionIds ?? suggested?.tasks.map((item) => item.clientKey) ?? []);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [votes, setVotes] = useState<Record<string, { verdict: string; reason: string }>>({});
  const [reason, setReason] = useState<string | null>(null);
  const choose = (options: string[], id: string, checked: boolean) => checked ? [...options, id] : options.filter((value) => value !== id);
  const current = thread.messages.find((message) => message.attempt?.id === thread.currentAttemptId);
  const review = current?.review;
  const options = checklist?.options ?? suggested?.tasks.map((task) => ({ id: task.clientKey, label: task.title, artifactId: undefined }));
  const rejectReason = checklist?.rejectRequiresReason || confirmation?.rejectRequiresReason;
  const sample = (artifactId: string, label: string) => {
    const file = fileFor(artifactId);
    return file ? <ThreadFile file={file} label={label} /> : <RequestFile companyId={companyId} artifactId={artifactId} optionLabel={label} />;
  };
  return (
    <>
      {questions?.filter((question) => question.options.length).map((question) => (
        <fieldset key={question.id} className="grid gap-2 sm:grid-cols-2" disabled={busy}>
          <legend className="mb-2 text-sm font-medium"><Markdown>{question.prompt}</Markdown></legend>
          {question.options.map((option) => (
            <div key={option.id} className="grid gap-1">
              <label className="flex h-full cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-3 text-sm hover:bg-muted/60 has-checked:border-primary has-checked:bg-primary/5">
                <input className="accent-primary"
                  type={question.selectionMode === "multi" ? "checkbox" : "radio"}
                  name={`question-${question.id}`}
                  checked={answers[question.id]?.includes(option.id) ?? false}
                  onChange={(event) => setAnswers({ ...answers, [question.id]: question.selectionMode === "multi"
                    ? choose(answers[question.id] ?? [], option.id, event.target.checked) : [option.id] })}
                />
                {option.label}
              </label>
              {option.description && <p className="text-sm text-muted-foreground">{option.description}</p>}
              {option.artifactId && sample(option.artifactId, option.label)}
            </div>
          ))}
        </fieldset>
      ))}
      {options?.map((option) => (
        <div key={option.id} className="grid gap-1">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={checks.includes(option.id)} onChange={(event) => setChecks(choose(checks, option.id, event.target.checked))} disabled={busy} />
            {option.label}
          </label>
          {option.artifactId && sample(option.artifactId, option.label)}
        </div>
      ))}
      {verdicts?.items.map((item) => (
        <fieldset key={item.id} className="grid gap-2" disabled={busy}>
          <legend className="text-sm font-medium">{item.label}</legend>
          {item.description && <Markdown>{item.description}</Markdown>}
          {ReviewPreviewUrl.safeParse(item.href).success && <a className="text-sm text-primary hover:underline" href={item.href} target="_blank" rel="noreferrer noopener">{t("readSource")}</a>}
          <select aria-label={item.label} value={votes[item.id]?.verdict ?? ""} onChange={(event) => setVotes({ ...votes, [item.id]: { verdict: event.target.value, reason: "" } })}>
            <option value="">{t("chooseVerdict")}</option>
            {verdicts.verdicts.map((verdict) => <option key={verdict} value={verdict}>{t("verdictLabel", { verdict })}</option>)}
          </select>
          {verdicts.requireReasonOn.some((verdict) => verdict === votes[item.id]?.verdict) && (
            <Textarea aria-label={t("decisionReason")} value={votes[item.id]?.reason ?? ""} maxLength={4000} onChange={(event) => {
              const vote = votes[item.id];
              if (vote) setVotes({ ...votes, [item.id]: { ...vote, reason: event.target.value } });
            }} />
          )}
        </fieldset>
      ))}
      {reason !== null && <Textarea aria-label={t("decisionReason")} value={reason} maxLength={4000} onChange={(event) => setReason(event.target.value)} />}
      <div className="flex flex-wrap items-center gap-2">
        {actions.map(({ key, label }) => {
          if ((key === "refuse" && (review || documentReview)) || (key === "accept" && (confirmation?.inWords || hideAccept)) ||
            (key === "approve" && approval?.effect?.kind === "turn_on_shell_network" && !canConfigure)) return null;
          if (key === "respond" && !questions?.some((question) => question.options.length)) return null;
          const disabled = busy ||
            (key === "approve" && review?.assetId && !thread.messages.some((message) => message.attempt?.id === thread.currentAttemptId &&
              message.attachments.some((file) => file.assetId === review.assetId))) ||
            (key === "respond" && (!Object.values(answers).some((value) => value.length) || questions?.some((question) => question.required && !answers[question.id]?.length))) ||
            (key === "verdicts" && (!verdicts || verdicts.items.some((item) => !votes[item.id]?.verdict ||
              (verdicts.requireReasonOn.some((verdict) => verdict === votes[item.id]?.verdict) && !votes[item.id]?.reason.trim())))) ||
            (key === "accept" && checklist && (checks.length < checklist.minSelected || checks.length > (checklist.maxSelected ?? Infinity))) ||
            (key === "accept" && suggested && !checks.length) ||
            (key === "reject" && reason !== null && !reason.trim());
          return <Button key={key} type="button" variant={key === "reject" && payload?.setup === true ? "ghost" : key === "reject" || key === "refuse" ? "outline" : "default"} disabled={!!disabled} onClick={() => {
            if (key === "reject" && rejectReason && reason === null) return setReason("");
            if (key === "reject") return act(key, { reason: reason ?? "" });
            if (key === "respond") return act(key, { answers: Object.entries(answers).filter(([, value]) => value.length).map(([questionId, optionIds]) => ({ questionId, optionIds })) });
            if (key === "verdicts") return act(key, { verdicts: Object.entries(votes).map(([id, vote]) => ({ id, ...vote })) });
            if (key === "accept" && checklist) return act(key, { selectedOptionIds: checks });
            if (key === "accept" && suggested) return act(key, { selectedClientKeys: checks });
            if (review) return act(key, { shownRevision: review.revisionId });
            if (current?.document?.decisionVersion && (key === "approve" || key === "accept")) return act(key, { shownDocument: current.document.decisionVersion });
            act(key);
          }}>{key === "reject" ? (payload?.setup === true && payload.optional === true ? t("skipConnection") : confirmation?.rejectLabel ?? checklist?.rejectLabel ?? label) :
            key === "approve" && approval?.effect?.kind === "set_goal" && !approval.effect.change ? t("approveTarget") :
            key === "approve" && approval?.effect?.kind === "change_north_star" && approval.subject?.kind === "north_star" ? t(approval.subject.current ? "approveGoalChange" : "approveGoal") :
            key === "approve" && approval?.effect?.kind === "accept_plan" ? t("acceptPlan") : key === "approve" && decisionLabel && (!review || approval?.effect?.kind === "send_out" && approval.effect.scope) ? decisionLabel : key === "approve" && documentReview && !approval?.effect && !review && label === "Approve" ? (current?.document?.documentType ? t("approveDocumentType", { type: current.document.documentType }) : t("approveDocument")) : label}</Button>;
        })}
        {other}
      </div>
    </>
  );
}
