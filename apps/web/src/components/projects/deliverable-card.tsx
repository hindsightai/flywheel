"use client";

import { Paperclip } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Artifact, Project } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useArtifact } from "@/lib/api/artifacts";
import { ProjectStatusBadge } from "@/components/project-status-badge";

/**
 * P11d D4: the project page leads with the promise, the state and the thing.
 *
 * The deliverable already existed twice in the model. `project.deliverable` is the promise, a sentence.
 * `project.deliverableArtifactId` is the thing. No page put them together, and this page was 183 lines and named
 * neither. Where a half is missing the card says it is missing, because an empty box reads as a loading state.
 *
 * The header row carries the state. The schedule kind of D5 goes beside the status badge on this row when the web
 * has that field.
 */
export function DeliverableCard({ project, slug, companyId }: { project: Project; slug: string; companyId: string }) {
  const t = useTranslations("projects.page.deliverable");
  const thing = useArtifact(companyId, project.deliverableArtifactId);

  return (
    <section data-testid="project-deliverable" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-[21px]">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("heading")}</h2>
        <ProjectStatusBadge status={project.status} />
      </div>
      {project.deliverable ? (
        <p className="text-[15px] font-medium leading-[21px] text-foreground">{project.deliverable}</p>
      ) : (
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("promiseEmpty")}</p>
      )}
      {project.deliverableArtifactId === null ? (
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("nothingAttached")}</p>
      ) : thing.data ? (
        <Thing artifact={thing.data} slug={slug} />
      ) : null}
    </section>
  );
}

/**
 * The thing that satisfies the promise. A document opens on its task; a file downloads; text and a document both
 * show their opening lines, because a title and a kind look the same on everything a company makes here.
 */
function Thing({ artifact, slug }: { artifact: Artifact; slug: string }) {
  const t = useTranslations("artifacts");
  const text = artifact.kind === "text" ? artifact.body : artifact.preview;
  return (
    <div data-testid="project-deliverable-artifact" className="flex flex-col gap-2 rounded-lg border border-border bg-muted/40 p-3">
      <div className="flex items-center gap-2">
        <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        {artifact.kind === "document" && artifact.documentId && artifact.taskIdentifier ? (
          <Link
            href={`/c/${slug}/tasks/${artifact.taskIdentifier}?tab=documents&document=${artifact.documentId}`}
            className="min-w-0 flex-1 truncate text-[13px] font-medium text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary"
          >
            {artifact.title}
          </Link>
        ) : (
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{artifact.title}</span>
        )}
        <Badge variant="neutral">{t(`kind.${artifact.kind}`)}</Badge>
      </div>
      {text ? <p className="line-clamp-3 whitespace-pre-wrap text-[12px] leading-[17px] text-foreground/80">{text}</p> : null}
      {artifact.asset ? (
        <a href={artifact.asset.url} download className="self-start truncate text-[12px] text-primary underline">
          {artifact.asset.filename ?? t("download")}
        </a>
      ) : null}
    </div>
  );
}
