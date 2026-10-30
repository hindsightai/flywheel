"use client";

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

/** One handed-over document, in the thread where it happened. The title is the link; the preview is the first lines. */
export function ArtifactEntry({ artifact, slug }: { artifact: Artifact; slug: string }) {
  const t = useTranslations("task");
  const href = artifactHref(slug, artifact);
  return (
    <article className="rounded-lg border border-border bg-card p-3">
      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        <FileText className="size-3.5" aria-hidden />
        {artifact.producedByAgentName ? t("handedOver", { agent: artifact.producedByAgentName }) : t("handedOverBySomeone")}
      </div>
      <Link href={href} className="mt-1 block text-[14px] font-medium text-foreground hover:underline">
        {artifact.title}
      </Link>
      {artifact.preview ? <p className="mt-1 line-clamp-2 text-[12.5px] text-muted-foreground">{artifact.preview}</p> : null}
    </article>
  );
}
