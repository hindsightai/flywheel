"use client";

import type { MouseEvent } from "react";
import { FileText } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Artifact } from "@hindsight-os/shared";
import { Link } from "@/i18n/navigation";
import { companyHref } from "@/components/nav-items";

/** Where a hand-over opens: the task that produced it, on the document when the artifact has one. */
export function artifactHref(slug: string, artifact: Artifact): string {
  const task = companyHref(slug, `tasks/${artifact.taskIdentifier ?? ""}`);
  return artifact.documentId ? `${task}?document=${artifact.documentId}` : task;
}

/**
 * One handed-over document, in the thread where it happened. The title is the link; the preview is the first lines.
 * The thread is on the same task page as the link, so a plain click opens the document there through `onOpenDocument`.
 * A click with a modifier key still follows the link, so the document can open in a new tab.
 */
export function ArtifactEntry({ artifact, slug, onOpenDocument }: { artifact: Artifact; slug: string; onOpenDocument?: ((documentId: string) => void) | undefined }) {
  const t = useTranslations("task");
  const href = artifactHref(slug, artifact);
  const documentId = artifact.documentId;
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!onOpenDocument || !documentId) return;
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpenDocument(documentId);
  };
  return (
    <article className="rounded-lg border border-border bg-card p-3">
      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        <FileText className="size-3.5" aria-hidden />
        {artifact.producedByAgentName ? t("handedOver", { agent: artifact.producedByAgentName }) : t("handedOverBySomeone")}
      </div>
      <Link href={href} onClick={onClick} className="mt-1 block text-[14px] font-medium text-foreground hover:underline">
        {artifact.title}
      </Link>
      {artifact.preview ? <p className="mt-1 line-clamp-2 text-[12.5px] text-muted-foreground">{artifact.preview}</p> : null}
    </article>
  );
}
