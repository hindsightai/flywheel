"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { MessageSquare, Pencil, BookOpen } from "lucide-react";
import { Button, Textarea } from "@hindsightai/ui";
import { Markdown } from "@/components/markdown";
import { LineDiffView } from "@/components/documents/line-diff-view";
import { anchorPassage, readDraft, rebaseComments, submittedComment, type ReviewDraft, type InlineReviewSubmission, type ReviewComment } from "@/lib/inline-review-draft";
import { selectedPassage } from "@/lib/review-markdown";
import { ReviewFeedback } from "./review-feedback";

export interface ReviewEditorActions {
  submissionId: string;
  disabled: boolean;
  edited: boolean;
  approve: () => void;
  requestRevision: () => void;
  documentReview?: Pick<InlineReviewSubmission, "body" | "comments" | "acceptedAnnotationIds"> | undefined;
  clearSubmittedDraft: () => void;
}

export interface ReviewActionOptions {
  actionsOnly?: boolean | undefined;
  renderActions?: ((editor: ReviewEditorActions) => ReactNode) | undefined;
}

interface Props extends ReviewActionOptions {
  storageKey: string;
  companyId: string;
  documentId: string;
  revision: number;
  snapshotKey?: string | undefined;
  body: string;
  previousBody?: string | null | undefined;
  priorAnnotationIds?: string[] | undefined;
  slug?: string | undefined;
  disabledReason?: string | undefined;
  approvalAction?: string | undefined;
  onSubmit: (submission: InlineReviewSubmission) => Promise<void>;
}

export function InlineDocumentReview(props: Props) {
  return <ReviewSession key={props.storageKey} {...props} />;
}

function ReviewComparison({ title, previous, body }: { title: string; previous: string; body: string }) {
  const [open, setOpen] = useState(false);
  return <details className="border-t border-border pt-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">{title}</summary>
    {open && <LineDiffView previous={previous} body={body} className="mt-2" />}
  </details>;
}

function ReviewSession({ storageKey, companyId, documentId, revision, snapshotKey = String(revision), body, previousBody, priorAnnotationIds, slug, disabledReason, approvalAction, onSubmit, actionsOnly, renderActions }: Props) {
  const t = useTranslations("inlineReview");
  const key = `inline-document-review:v1:${storageKey}`;
  const [draft, setDraft] = useState<ReviewDraft | null>(null);
  const [mode, setMode] = useState<"read" | "edit">("read");
  const [choosingPassage, setChoosingPassage] = useState(false);
  const [error, setError] = useState("");
  const [storageError, setStorageError] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const sending = useRef(false);
  const article = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const readingPosition = useRef<{ top: number; source: number; fraction: number } | null>(null);
  const selection = useRef<[number, number] | null>(null);
  const [archived, setArchived] = useState<ReviewDraft[]>([]);

  useEffect(() => {
    let saved: ReviewDraft | null = null;
    try {
      saved = readDraft(key);
      const past: ReviewDraft[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const name = localStorage.key(i);
        if (name?.startsWith(key + ":revision:")) {
          const old = readDraft(name);
          if (old) past.push(old);
        }
      }
      setArchived(past);
    } catch { setStorageError(true); }
    setDraft(saved ?? { revision, snapshotKey, body, submissionId: crypto.randomUUID(), comments: [], composer: null, note: "", acceptedAnnotationIds: [] });
    // An incoming revision must preserve a draft already open in this session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!draft) return <p role="status" className="text-sm text-muted-foreground">{t("loading")}</p>;
  const current = draft;
  const superseded = current.revision !== revision || current.snapshotKey !== snapshotKey;
  const locked = !!disabledReason || conflict || superseded || sent;
  const off = locked || busy;
  const edited = current.body !== body;

  function save(patch: Partial<ReviewDraft>) {
    const next = { ...current, ...patch, submissionId: crypto.randomUUID() };
    setDraft(next);
    setError("");
    try { localStorage.setItem(key, JSON.stringify(next)); setStorageError(false); } catch { setStorageError(true); }
  }

  function changeMode(view: "read" | "edit") {
    if (view === mode) return;
    const root = (article.current ?? textarea.current)?.closest<HTMLElement>("[data-reader-scroll]");
    if (root && view === "edit" && article.current) {
      const top = root.getBoundingClientRect().top + 64;
      const first = Array.from(article.current.querySelectorAll<HTMLElement>("[data-source-start]"))
        .find(node => node.getBoundingClientRect().bottom > top);
      readingPosition.current = {
        top: root.scrollTop,
        source: selection.current?.[0] ?? Number(first?.dataset.sourceStart ?? 0),
        fraction: root.scrollTop / Math.max(1, root.scrollHeight - root.clientHeight),
      };
    }
    setMode(view);
    setChoosingPassage(false);
    setError("");
    selection.current = null;
    if (!root) return;
    requestAnimationFrame(() => {
      const saved = readingPosition.current;
      if (!saved || !root.isConnected) return;
      if (view === "edit" && textarea.current) {
        textarea.current.setSelectionRange(saved.source, saved.source);
        textarea.current.scrollTop = saved.fraction * (textarea.current.scrollHeight - textarea.current.clientHeight);
      } else if (view === "read" && article.current) {
        root.scrollTop = saved.top;
      }
    });
  }

  function changeText(value: string, caret: number) {
    const updated = rebaseComments(current.comments, current.body, value, caret);
    selection.current = null;
    save({ body: value, comments: updated });
  }

  function rememberSelection() {
    if (mode === "read") {
      selection.current = article.current && selectedPassage(article.current, current.body);
    } else if (textarea.current) {
      const { selectionStart, selectionEnd } = textarea.current;
      selection.current = selectionStart < selectionEnd ? [selectionStart, selectionEnd] : null;
    }
  }

  function startComment() {
    if (off || current.composer) return;
    if (current.comments.length >= 100) { setError(t("commentLimit")); return; }
    const range = selection.current;
    if (!range) {
      setChoosingPassage(true);
      setError("");
      return;
    }
    setChoosingPassage(false);
    const [start, end] = range;
    if (end - start > 2000) { setError(t("quoteLimit")); return; }
    save({ composer: { ...anchorPassage(current.body, start, end, edited ? "draft" : "original"), body: "" } });
    selection.current = null;
    setMode("read");
  }

  async function submit(outcome: InlineReviewSubmission["outcome"]) {
    if (sending.current || off || current.composer) return;
    sending.current = true;
    setBusy(true);
    setError("");
    // Persist the id before sending, even when the reviewer approved without making edits.
    try { localStorage.setItem(key, JSON.stringify(current)); } catch { setStorageError(true); }
    try {
      await onSubmit({ submissionId: current.submissionId, outcome, body: current.body, comments: current.comments.map(submittedComment),
        ...(current.note.trim() ? { note: current.note.trim() } : {}),
        ...(current.acceptedAnnotationIds.length ? { acceptedAnnotationIds: current.acceptedAnnotationIds } : {}),
      });
      setSent(true);
      try { localStorage.removeItem(key); } catch { setStorageError(true); }
    } catch (err) {
      if (err && typeof err === "object" && "status" in err && err.status === 409) setConflict(true);
      else setError(t("submitError"));
    } finally { sending.current = false; setBusy(false); }
  }

  function commentCard(comment: ReviewComment) {
    const index = current.comments.indexOf(comment);
    return <div key={index} className="space-y-1 rounded-md bg-muted/55 p-3 text-sm">
      <blockquote className="whitespace-pre-wrap break-words text-muted-foreground">{comment.quote}</blockquote>
      <p className="whitespace-pre-wrap break-words">{comment.body}</p>
      <Button disabled={off} size="sm" variant="ghost" onClick={event => {
        // The button disappears. Keep focus in the reader so the dialog
        // does not send it back to the first control above the document.
        event.currentTarget.closest<HTMLElement>("[data-reader-scroll]")?.focus({ preventScroll: true });
        save({ comments: current.comments.filter((_, i) => i !== index) });
      }}>{t("removeComment")}</Button>
    </div>;
  }

  function renderBlock(start: number, end: number, content: ReactNode) {
    const comments = current.comments.filter(c => !c.detached && c.start >= start && c.start < end);
    return <section className={comments.length ? "grid items-start gap-3 lg:grid-cols-[minmax(0,68ch)_minmax(12rem,1fr)]" : "max-w-[68ch]"}><div className="min-w-0">{content}</div>
      {comments.length > 0 && <aside aria-label={t("passageComments")} className="grid min-w-0 gap-2">{comments.map(commentCard)}</aside>}
    </section>;
  }

  function openCurrentRevision() {
    try {
      localStorage.setItem(key + ":revision:" + current.submissionId, JSON.stringify(current));
      setArchived([...archived.filter(old => old.submissionId !== current.submissionId), current]);
      save({ revision, snapshotKey, body, comments: [], composer: null, note: "", acceptedAnnotationIds: [] });
      setMode("read");
      setConflict(false);
    } catch { setStorageError(true); }
  }
  const detached = current.comments.filter(c => c.detached);
  const canRequest = edited || !!current.note.trim() || current.comments.length > 0 || !!priorAnnotationIds?.some(id => !current.acceptedAnnotationIds.includes(id));
  const toolsOff = off || !!current.composer;
  const actions = renderActions?.({
    disabled: toolsOff, edited, submissionId: current.submissionId,
    approve: () => { void submit("approve"); },
    requestRevision: () => { if (canRequest) void submit("request_revision"); },
    documentReview: edited || current.comments.length || current.acceptedAnnotationIds.length ? {
      body: current.body, comments: current.comments.map(submittedComment), acceptedAnnotationIds: current.acceptedAnnotationIds,
    } : undefined,
    clearSubmittedDraft: () => {
      try {
        if (readDraft(key)?.submissionId === current.submissionId) localStorage.removeItem(key);
      } catch { setStorageError(true); }
    },
  });
  if (actionsOnly) return <>{actions}{(error || disabledReason || conflict || superseded || current.composer) && <p role="status">{error || disabledReason || t("openReviewDraft")}</p>}</>;
  return <div className="grid min-w-0 grid-cols-1 gap-5" onKeyDown={event => {
    if (event.altKey && event.key.toLowerCase() === "m") { event.preventDefault(); rememberSelection(); startComment(); }
  }}>
    {archived.map(old => <details key={old.submissionId} className="border-b border-border pb-2">
      <summary className="cursor-pointer text-sm font-medium">{t("archived", { revision: old.revision })}</summary>
      <p className="my-3 whitespace-pre-wrap break-words">{old.body}</p>
      {[...old.comments, ...(old.composer ? [old.composer] : [])].map((comment, index) => <div key={index} className="mb-2 text-sm">
        <blockquote className="text-muted-foreground">{comment.quote}</blockquote><p>{comment.body}</p>
      </div>)}{old.note && <p className="text-sm">{old.note}</p>}
    </details>)}
    <div className="sticky top-0 z-10 grid gap-2 border-b border-border bg-background py-2">
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label={t("documentMode")} className="inline-flex rounded-md bg-muted p-1">
          {(["read", "edit"] as const).map(view => <Button key={view} variant="ghost" size="sm" aria-pressed={view === mode}
            className="gap-2 aria-pressed:bg-background aria-pressed:shadow-sm" disabled={toolsOff}
            onClick={() => changeMode(view)}>
            {view === "read" ? <BookOpen aria-hidden className="size-4" /> : <Pencil aria-hidden className="size-4" />}{t(view)}
          </Button>)}
        </div>
        <Button variant="outline" size="sm" aria-keyshortcuts="Alt+M" disabled={toolsOff}
          onMouseDown={event => event.preventDefault()} onClick={startComment}><MessageSquare aria-hidden className="size-4" />{t("comment")}</Button>
        {choosingPassage && <Button size="sm" variant="ghost" onClick={() => { setChoosingPassage(false); selection.current = null; setError(""); }}>{t("cancel")}</Button>}
      </div>
      {mode === "edit" && !choosingPassage && <p role="status" className="text-sm text-muted-foreground">{t("editingDraft", { revision })}</p>}
      {choosingPassage && <p role="status" className="text-sm text-muted-foreground">{t(mode === "edit" ? "selectHelp" : "choosePassage")}</p>}
    </div>
    {mode === "read" ? <div data-review-body className="min-w-0 [overflow-wrap:anywhere]" ref={article} onPointerUp={rememberSelection} onKeyUp={rememberSelection} onMouseUp={() => { rememberSelection(); if (choosingPassage && selection.current) startComment(); }}>
      <Markdown slug={slug} reviewBlock={renderBlock} reviewHighlights={[...current.comments.filter(c => !c.detached), ...(current.composer ? [current.composer] : [])]} className="gap-4 text-base leading-7 [&_h2]:text-xl [&_h3]:text-lg [&_li+li]:mt-2 [&_li>p+p]:mt-1 [&_a]:underline [&_a]:underline-offset-2">{current.body}</Markdown>
    </div> : <Textarea ref={textarea} aria-label={t("editBody")} readOnly={toolsOff} autoFocus rows={16} maxLength={500000}
      className="min-h-64 resize-y text-base leading-7" value={current.body} onSelect={rememberSelection} onChange={event => changeText(event.target.value, event.target.selectionEnd)} />}
    {current.comments.some(c => !c.detached) && <details className="text-sm">
      <summary className="cursor-pointer font-medium">{t("allComments", { count: current.comments.length - detached.length })}</summary>
      <div className="mt-2 grid gap-2">{current.comments.filter(c => !c.detached).map(commentCard)}</div>
    </details>}
    {detached.length > 0 && <section className="space-y-2"><h3 className="font-medium">{t("detached")}</h3>{detached.map(commentCard)}</section>}
    {previousBody != null && <ReviewComparison title={t("compare")} previous={previousBody} body={body} />}
    {edited && <ReviewComparison title={t("yourChanges")} previous={body} body={current.body} />}
    {!!priorAnnotationIds?.length && <ReviewFeedback companyId={companyId} documentId={documentId} ids={priorAnnotationIds} disabled={off} accepted={current.acceptedAnnotationIds}
      onChange={acceptedAnnotationIds => save({ acceptedAnnotationIds })} />}
    <div className="sticky bottom-0 z-10 grid max-h-[48dvh] gap-2 overflow-y-auto border-t border-border bg-background py-3">
      {current.composer ? <section className="grid gap-2">
        <label htmlFor={key + ":comment"} className="text-sm font-medium">{t("commentBody")}</label>
        <blockquote className="max-h-14 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-primary/50 pl-3 text-sm text-muted-foreground">{current.composer.quote}</blockquote>
        <Textarea autoFocus id={key + ":comment"} disabled={off} rows={2} maxLength={10000} value={current.composer.body}
          onChange={event => save({ composer: { ...current.composer!, body: event.target.value } })} />
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" disabled={off} onClick={() => save({ composer: null })}>{t("cancel")}</Button>
          <Button size="sm" disabled={off || !current.composer.body.trim()} onClick={() =>
            save({ comments: [...current.comments, { ...current.composer!, body: current.composer!.body.trim() }], composer: null })}>{t("addComment")}</Button>
        </div>
      </section> : renderActions ? <>{current.note && <p className="whitespace-pre-wrap">{current.note}</p>}{actions}</> : <>
        {(noteOpen || current.note) && <Textarea autoFocus={noteOpen} aria-label={t("generalNote")} placeholder={t("generalNote")} rows={2} maxLength={10000} disabled={off} value={current.note} onChange={event => save({ note: event.target.value })} />}
        {edited && approvalAction && <p className="text-sm font-medium">{approvalAction}</p>}
        {current.comments.length > 0 && <p className="text-xs leading-5 text-muted-foreground">{t("approvalEffect")}</p>}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {!noteOpen && !current.note && <Button variant="ghost" size="sm" className="mr-auto" disabled={off} onClick={() => setNoteOpen(true)}>{t("addNote")}</Button>}
          <Button variant="outline" disabled={toolsOff} onClick={() => {
            if (canRequest) void submit("request_revision"); else { setNoteOpen(true); setError(t("revisionNeedsNote")); }
          }}>{t("request")}</Button>
          <Button disabled={toolsOff} onClick={() => void submit("approve")}>{edited ? t("approveEdited") : approvalAction ?? t("approve")}</Button>
        </div>
      </>}
      {storageError && <p role="alert" className="text-sm text-destructive">{t("storageError")}</p>}
      {(disabledReason || conflict || superseded) && <p role="alert" className="text-sm font-medium">{disabledReason || t("conflict", { revision: current.revision })}</p>}
      {superseded && <Button className="justify-self-start" variant="outline" size="sm" onClick={openCurrentRevision}>{t("openCurrent", { revision })}</Button>}
      {error && <p role="alert" className="text-sm">{error}</p>}
      {sent && <p role="status" className="text-sm">{t("submitted")}</p>}
    </div>
  </div>;
}
