"use client";

import { useState, type FormEvent } from "react";
import { History, Pencil, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { DocumentDetail } from "@hindsight-os/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  buttonVariants,
  IconButton,
  Input,
  Label,
  Skeleton,
  Textarea,
} from "@hindsight-os/ui";
import { useDeleteDocument, useDocument, useRenameDocument, useReviseDocument, useRevision } from "@/lib/api/documents";
import { formatDateTime } from "@/lib/format";
import { useCompany } from "@/components/company-context";
import { useActorLabel } from "@/components/actor-chip";
import { ErrorState } from "@/components/error-state";
import { Markdown } from "@/components/markdown";
import { CardSkeleton } from "@/components/page-skeleton";
import { RevisionHistory } from "@/components/documents/revision-history";

/** The selected document: title (rename), current body as markdown, edit → new revision with a summary, history, delete. */
export function DocumentView({ companyId, documentId, onDeleted }: { companyId: string; documentId: string; onDeleted: () => void }) {
  const company = useCompany();
  const t = useTranslations("documents");
  const tt = useTranslations("tasks");
  const label = useActorLabel(companyId);
  const doc = useDocument(companyId, documentId);
  const revise = useReviseDocument(companyId, documentId);
  const rename = useRenameDocument(companyId, documentId);
  const remove = useDeleteDocument(companyId);
  const [editBase, setEditBase] = useState<DocumentDetail["currentRevision"] | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const older = useRevision(companyId, documentId, viewing);

  if (doc.isPending) return <CardSkeleton className="h-48" />;
  if (doc.error) return <ErrorState error={doc.error} onRetry={() => void doc.refetch()} />;
  const current = doc.data;
  const shown = viewing === null ? current.currentRevision : older.data;

  const submitRename = (event: FormEvent) => {
    event.preventDefault();
    const title = titleDraft.trim();
    if (!title || rename.isPending) return;
    rename.mutate(
      { title },
      {
        onSuccess: () => {
          toast.success(t("renamed"));
          setRenaming(false);
        },
      },
    );
  };

  const save = (body: string, summary: string) => {
    revise.mutate(
      { body, ...(current.ownerKind === "work_product" && editBase ? { baseRevisionId: editBase.id } : {}), ...(summary ? { summary } : {}) },
      {
        onSuccess: (revised: DocumentDetail) => {
          toast.success(t("revised", { n: revised.currentRevision.revisionNumber }));
          setEditBase(null);
          setViewing(null);
        },
      },
    );
  };

  return (
    <article className="flex min-w-0 flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        {renaming ? (
          <form onSubmit={submitRename} className="flex items-center gap-2">
            <Input aria-label={t("renameLabel")} value={titleDraft} onChange={(event) => setTitleDraft(event.target.value)} autoFocus maxLength={200} className="w-64" />
            <Button type="submit" variant="outline" size="sm" disabled={rename.isPending || !titleDraft.trim()}>
              {t("saveTitle")}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setRenaming(false)}>
              {t("cancel")}
            </Button>
          </form>
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <h3 className="truncate text-[16px] font-semibold tracking-tight">{current.title}</h3>
            <IconButton
              aria-label={t("rename")}
              onClick={() => {
                setTitleDraft(current.title);
                setRenaming(true);
              }}
            >
              <Pencil />
            </IconButton>
          </div>
        )}
        <div className="flex items-center gap-1">
          {!editBase && viewing === null ? (
            <Button variant="outline" size="sm" onClick={() => setEditBase(current.currentRevision)}>
              <Pencil />
              {t("edit")}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={() => setHistoryOpen((value) => !value)}>
            <History />
            {historyOpen ? t("hideHistory") : t("history")}
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <IconButton aria-label={t("delete")} disabled={remove.isPending}>
                <Trash2 />
              </IconButton>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{t("deleteHeading", { title: current.title })}</AlertDialogTitle>
                <AlertDialogDescription>{t("deleteDescription")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: "destructive" })}
                  onClick={() =>
                    remove.mutate(documentId, {
                      onSuccess: () => {
                        toast.success(t("deleted", { title: current.title }));
                        onDeleted();
                      },
                    })
                  }
                >
                  {t("confirmDelete")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] leading-[17px] text-muted-foreground">
        {viewing !== null ? (
          <>
            <span className="font-medium text-warning-text">{t("viewing", { n: viewing })}</span>
            <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setViewing(null)}>
              {t("backToCurrent")}
            </Button>
          </>
        ) : (
          <>
            <span className="font-mono font-medium text-foreground">{t("revisionLabel", { n: current.currentRevision.revisionNumber })}</span>
            <span>{t("by", { author: label(current.currentRevision.author) ?? tt("someone") })}</span>
            <time dateTime={current.currentRevision.createdAt} className="tabular-nums">
              {formatDateTime(current.currentRevision.createdAt)}
            </time>
            {current.currentRevision.summary ? <span className="truncate">{current.currentRevision.summary}</span> : null}
          </>
        )}
      </div>

      {historyOpen ? <RevisionHistory companyId={companyId} documentId={documentId} currentNumber={current.currentRevision.revisionNumber} viewing={viewing} onSelect={(n) => setViewing(n === current.currentRevision.revisionNumber ? null : n)} /> : null}

      {editBase ? (
        <DocumentEditor initialBody={editBase.body} isPending={revise.isPending} onSave={save} onCancel={() => setEditBase(null)} />
      ) : viewing !== null && older.error ? (
        <ErrorState error={older.error} onRetry={() => void older.refetch()} />
      ) : !shown ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        <Markdown slug={company.slug}>{shown.body}</Markdown>
      )}
    </article>
  );
}

function DocumentEditor({ initialBody, isPending, onSave, onCancel }: { initialBody: string; isPending: boolean; onSave: (body: string, summary: string) => void; onCancel: () => void }) {
  const t = useTranslations("documents");
  const [body, setBody] = useState(initialBody);
  const [summary, setSummary] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave(body, summary.trim());
      }}
      className="flex flex-col gap-3"
    >
      <Label htmlFor="document-body" className="sr-only">
        {t("body")}
      </Label>
      <Textarea id="document-body" value={body} onChange={(event) => setBody(event.target.value)} rows={16} className="font-mono text-[12px]" />
      <Input aria-label={t("summary")} placeholder={t("summaryPlaceholder")} value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={500} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("cancel")}
        </Button>
        <Button type="submit" variant="outline" disabled={isPending || body === initialBody}>
          {isPending ? t("saving") : t("saveRevision")}
        </Button>
      </div>
    </form>
  );
}
