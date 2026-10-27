"use client";

import { useState } from "react";
import { Paperclip, Pencil } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Artifact, Project } from "@hindsight-os/shared";
import { Badge, Button, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useArtifact, useArtifacts } from "@/lib/api/artifacts";
import { formatDate } from "@/lib/format";
import { ProjectStatusBadge } from "@/components/project-status-badge";

const NONE = "none";

/**
 * What the card says about when.
 *
 * `by_date` with a day names the day, because the day is the fact. Every other state names the kind, which is
 * the statement the caller made. A `by_date` project whose day nobody has chosen says so.
 */
function scheduleLine(project: Project, t: (key: string, values?: Record<string, string>) => string, format: (date: string) => string): string {
  if (project.scheduleKind === "by_date") return project.targetDate ? t("dueOn", { date: format(project.targetDate) }) : t("noDay");
  return t(project.scheduleKind);
}

/**
 * P11d D4: the project page leads with the promise, the state and the thing.
 *
 * The deliverable already existed twice in the model. `project.deliverable` is the promise, a sentence.
 * `project.deliverableArtifactId` is the thing. No page put them together, and this page was 183 lines and named
 * neither. Where a half is missing the card says it is missing, because an empty box reads as a loading state.
 *
 * The header row carries the state. P11e Task 6 put the schedule kind of D5 beside the status badge on that row.
 *
 * P11d Task 6: the page owns the mutation, as it already does for the summary, so the card stays free of fetch
 * wiring.
 *
 * P11d Task 7: the Boss attaches the thing. He may attach, replace and clear. An agent gets a narrower power.
 */
export function DeliverableCard({
  project,
  slug,
  companyId,
  isPending,
  onSave,
  onAttach,
}: {
  project: Project;
  slug: string;
  companyId: string;
  isPending: boolean;
  /** Call `done` when the save succeeded, to leave edit mode. */
  onSave: (next: string, done: () => void) => void;
  onAttach: (artifactId: string | null) => void;
}) {
  const t = useTranslations("projects.page.deliverable");
  const tt = useTranslations("task");
  const thing = useArtifact(companyId, project.deliverableArtifactId);
  const gallery = useArtifacts(companyId, { kinds: [], search: "" });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(project.deliverable);

  return (
    <section data-testid="project-deliverable" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-[21px]">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("heading")}</h2>
        <div className="flex items-center gap-2">
          {/* D5: when the work is due is part of the project's state, so it reads beside the status. */}
          <span className="whitespace-nowrap text-[12px] tabular-nums text-muted-foreground">{scheduleLine(project, t, formatDate)}</span>
          <ProjectStatusBadge status={project.status} />
          {!editing ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft(project.deliverable);
                setEditing(true);
              }}
            >
              <Pencil />
              {tt("edit")}
            </Button>
          ) : null}
        </div>
      </div>
      {editing ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSave(draft.trim(), () => setEditing(false));
          }}
          className="flex flex-col gap-3"
        >
          <Label htmlFor="project-deliverable-field" className="sr-only">
            {t("heading")}
          </Label>
          <Textarea
            id="project-deliverable-field"
            aria-label={t("heading")}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={3}
            maxLength={600}
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(false)}>
              {tt("cancel")}
            </Button>
            <Button type="submit" variant="outline" disabled={isPending || draft === project.deliverable}>
              {isPending ? tt("saving") : tt("save")}
            </Button>
          </div>
        </form>
      ) : project.deliverable ? (
        <p className="text-[15px] font-medium leading-[21px] text-foreground">{project.deliverable}</p>
      ) : (
        <p className="text-[13px] leading-[19px] text-muted-foreground">{t("promiseEmpty")}</p>
      )}
      {project.deliverableArtifactId === null ? (
        <p className="text-[12px] leading-[17px] text-muted-foreground">{t("nothingAttached")}</p>
      ) : thing.data ? (
        <Thing artifact={thing.data} slug={slug} />
      ) : null}
      {/*
        The trigger reads blank until the gallery arrives, because the value is an id and the label lives on the
        option. The `Thing` block above already names what is attached, so nothing is hidden while it loads. The
        goal Select on this same page works the same way.
      */}
      <Select value={project.deliverableArtifactId ?? NONE} onValueChange={(value) => onAttach(value === NONE ? null : value)} disabled={isPending}>
        <SelectTrigger aria-label={t("attach")}>
          <SelectValue placeholder={t("nothingAttached")} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t("nothingAttached")}</SelectItem>
          {(gallery.data?.items ?? []).map((item) => (
            <SelectItem key={item.id} value={item.id}>
              {item.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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
