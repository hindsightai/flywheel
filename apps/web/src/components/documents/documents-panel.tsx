"use client";

import { useState } from "react";
import { FileText, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import type { AttachedDocument, DocumentOwnerKind } from "@hindsight-os/shared";
import { Button, cn } from "@hindsight-os/ui";
import { useDocuments } from "@/lib/api/documents";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import type { RequestedDocument } from "@/lib/requested-documents";
import { DocumentView } from "@/components/documents/document-view";
import { NewDocumentDialog } from "@/components/documents/new-document-dialog";
import { RequestSubject } from "@/components/tasks/request-subject";

/**
 * Spec §8: one panel for the four document owners (task, goal, agent, company). Master–detail:
 * the owner's documents on the left, the selected one on the right; stacked below `lg`.
 * Its buttons are `outline`: every page that mounts it already carries the view's gradient action.
 */
export function DocumentsPanel({
  ownerKind,
  ownerId,
  heading,
  openDocumentId,
  layout = "wide",
  linked = [],
  attached = [],
}: {
  ownerKind: DocumentOwnerKind;
  ownerId: string;
  heading?: string | undefined;
  openDocumentId?: string | undefined;
  /**
   * `narrow` is the task's right column, beside the conversation. A 240px list down the side of a 560px panel
   * leaves the document 300px to be read in, so the list goes above it as a row and the document takes the width.
   * The caller names the panel there, so this drops its own heading too.
   */
  layout?: "wide" | "narrow" | undefined;
  /**
   * Documents another owner holds that a request on this task names, such as a plan. The list shows them too. While
   * the request waits, the panel shows the revision it asks about, with no edit button.
   */
  linked?: readonly RequestedDocument[] | undefined;
  /** The documents that the maker of the task attached. Another owner holds them. The list shows each one with a label. */
  attached?: readonly AttachedDocument[] | undefined;
}) {
  const company = useCompany();
  const t = useTranslations("documents");
  const documents = useDocuments(company.id, { ownerKind, ownerId });
  // Whoever sent the person here may already know which document they came to read: the Artifacts gallery does.
  const [selectedId, setSelectedId] = useState<string | null>(openDocumentId ?? null);
  const [removedId, setRemovedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  // The deleted document stays in the cached list until the invalidation lands; filtering it keeps it from being re-selected (and re-requested).
  const owned = (documents.data ?? []).filter((doc) => doc.id !== removedId);
  const asked = linked.filter((doc) => !owned.some((row) => row.id === doc.documentId)).map((doc) => ({ id: doc.documentId, title: doc.title, key: "", attached: false }));
  const chosen = attached.filter((doc) => !owned.some((row) => row.id === doc.id) && !asked.some((row) => row.id === doc.id)).map((doc) => ({ id: doc.id, title: doc.title, key: doc.key, attached: true }));
  const list: { id: string; title: string; key: string; attached: boolean }[] = [...asked, ...chosen, ...owned.map((doc) => ({ id: doc.id, title: doc.title, key: doc.key, attached: false }))];
  const selected = selectedId ?? list[0]?.id ?? null;
  // A hand-over link can name a document another owner holds, such as a pipeline. The panel still shows it.
  const outside = selectedId !== null && !list.some((doc) => doc.id === selectedId);

  const dialog = <NewDocumentDialog open={createOpen} onOpenChange={setCreateOpen} companyId={company.id} ownerKind={ownerKind} ownerId={ownerId} onCreated={(created) => setSelectedId(created.id)} />;
  const newButton = (
    <Button variant="outline" size="sm" onClick={() => setCreateOpen(true)}>
      <Plus />
      {t("new")}
    </Button>
  );

  if (documents.isPending) return <CardSkeleton className="h-48" />;
  if (documents.error) return <ErrorState error={documents.error} onRetry={() => void documents.refetch()} />;
  if (list.length === 0 && !outside) {
    return (
      <>
        <EmptyState icon={FileText} title={t("empty")} description={t("emptyHint")} action={newButton} />
        {dialog}
      </>
    );
  }

  const narrow = layout === "narrow";
  const waiting = linked.find((doc) => doc.documentId === selected && doc.waits && doc.subject !== null);
  return (
    <section
      data-testid="documents-panel"
      // Below sm on the task page the document takes the width of the window, less 16 px on each side.
      className={cn("flex flex-col gap-4 rounded-lg border border-border bg-card p-[21px]", narrow && "max-sm:-mx-6 max-sm:rounded-none max-sm:border-x-0 max-sm:px-4")}
    >
      {/* While a person decides a document, the panel shows that document and offers no new one. */}
      {waiting ? null : (
        <div className="flex items-center justify-between gap-3">
          {narrow ? <span /> : <h2 className="text-[16px] font-semibold tracking-tight">{heading ?? t("title")}</h2>}
          {newButton}
        </div>
      )}
      {/* `minmax(0, 1fr)`: a grid column grows to its widest line unless told not to, and the plan index is one line. */}
      <div className={cn("grid grid-cols-[minmax(0,1fr)] gap-5", !narrow && "lg:grid-cols-[240px_minmax(0,1fr)]")}>
        {/* A list of one names the document the panel already shows, so the panel opens straight on it. An attached document keeps its label. */}
        {list.length > 1 || chosen.length > 0 ? (
          <nav
            aria-label={t("list")}
            className={cn("gap-1", narrow ? "flex flex-row flex-wrap border-b border-border/60 pb-3" : "flex flex-col lg:border-r lg:border-border/60 lg:pr-4")}
          >
            {list.map((doc) => (
              <button
                key={doc.id}
                type="button"
                aria-current={doc.id === selected ? "true" : undefined}
                onClick={() => setSelectedId(doc.id)}
                className={cn(
                  "rounded-[10px] px-3 py-2 text-left transition-colors hover:bg-accent",
                  narrow ? "text-[12px] leading-[17px]" : "flex flex-col items-start gap-0.5",
                  doc.id === selected ? "bg-accent/60 text-foreground" : "text-muted-foreground",
                )}
              >
                <span className={narrow ? "font-medium" : "text-[13px] font-medium leading-[19px]"}>{doc.title}</span>
                {narrow ? null : <span className="font-mono text-[11px] text-muted-foreground">{doc.key}</span>}
                {/* The space keeps the title and the label as 2 words in the name of the button. */}
                {doc.attached ? (
                  <>
                    {" "}
                    <span className={cn("text-[11px] text-muted-foreground", narrow && "ml-1")}>{t("attached")}</span>
                  </>
                ) : null}
              </button>
            ))}
          </nav>
        ) : null}
        {waiting?.subject ? (
          <RequestSubject subject={waiting.subject} />
        ) : selected ? (
          <DocumentView
            key={selected}
            companyId={company.id}
            documentId={selected}
            onDeleted={() => {
              setRemovedId(selected);
              setSelectedId(null);
            }}
          />
        ) : (
          <p className="text-[13px] text-muted-foreground">{t("select")}</p>
        )}
      </div>
      {dialog}
    </section>
  );
}
