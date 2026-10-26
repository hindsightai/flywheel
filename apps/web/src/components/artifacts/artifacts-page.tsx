"use client";

import { useState } from "react";
import { FileText, Image as ImageIcon, Images, LayoutGrid, Paperclip, Rows3, Type, Video, X, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { ARTIFACT_KINDS, type Artifact, type ArtifactKind } from "@hindsight-os/shared";
import { Badge, Button, cn, Identity, IconButton, RelativeTime, SectionLabel, Toolbar } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useArtifacts, useRemoveArtifact } from "@/lib/api/artifacts";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";

const ICON: Record<ArtifactKind, LucideIcon> = { image: ImageIcon, video: Video, document: FileText, text: Type, file: Paperclip };

/**
 * Everything the agents produced — a person who wants to know whether any of this is working looks at what came
 * out, not at a run log. P9 W6: a grid of cards each with a preview (the first lines of text, or the kind's mark for
 * bytes, which are never rendered inline), the task it came from, who made it and when; grouped by task or flat.
 */
export function ArtifactsPage() {
  const company = useCompany();
  const t = useTranslations("artifacts");
  const [kinds, setKinds] = useState<ArtifactKind[]>([]);
  const [search, setSearch] = useState("");
  /*
   * Flat by default: grouping by task gives one card a full-width row.
   *
   * Almost every task here produces one artifact, so grouping turned twelve deliverables into twelve
   * sections, each a single card against a wide empty strip. The card already names its task, so flat loses
   * nothing and packs three to a row. The grouping is still a click away.
   */
  const [grouped, setGrouped] = useState(false);
  const gallery = useArtifacts(company.id, { kinds, search });

  const toggleKind = (kind: ArtifactKind) => setKinds((current) => (current.includes(kind) ? current.filter((k) => k !== kind) : [...current, kind]));

  return (
    <PageContainer>
      <PageHeader title={t("title")} />
      <Toolbar>
        <Toolbar.Search aria-label={t("search")} placeholder={t("searchPlaceholder")} value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="flex items-center gap-1">
          <Button variant={kinds.length === 0 ? "secondary" : "ghost"} size="sm" className="h-8" onClick={() => setKinds([])} aria-pressed={kinds.length === 0}>
            {t("all")}
          </Button>
          {ARTIFACT_KINDS.map((kind) => (
            <Button key={kind} variant={kinds.includes(kind) ? "secondary" : "ghost"} size="sm" className="h-8" onClick={() => toggleKind(kind)} aria-pressed={kinds.includes(kind)}>
              {t(`kind.${kind}`)}
            </Button>
          ))}
        </div>
        <Toolbar.Spacer />
        <Toolbar.Segment aria-label={t("arrange")}>
          <Toolbar.Button aria-label={t("group")} aria-pressed={grouped} active={grouped} hint={t("group")} onClick={() => setGrouped(true)}>
            <LayoutGrid />
          </Toolbar.Button>
          <Toolbar.Button aria-label={t("ungroup")} aria-pressed={!grouped} active={!grouped} hint={t("ungroup")} onClick={() => setGrouped(false)}>
            <Rows3 />
          </Toolbar.Button>
        </Toolbar.Segment>
      </Toolbar>
      {gallery.isPending ? (
        <CardSkeleton />
      ) : gallery.error ? (
        <ErrorState error={gallery.error} onRetry={() => void gallery.refetch()} />
      ) : gallery.data.total === 0 ? (
        <EmptyState icon={Images} title={t("empty")} description={t("emptyHint")} />
      ) : grouped ? (
        <div className="flex flex-col gap-6">
          {gallery.data.groups.map((group) => (
            <section key={group.taskId ?? "unattached"} className="flex flex-col gap-2">
              <SectionLabel count={group.count}>
                {group.taskIdentifier ? (
                  <Link href={`/c/${company.slug}/tasks/${group.taskIdentifier}`} className="font-mono text-foreground hover:underline">
                    {group.taskIdentifier}
                  </Link>
                ) : (
                  <span>{t("noTask")}</span>
                )}
                <span className="ml-2 font-medium normal-case tracking-normal text-foreground">{group.taskTitle}</span>
              </SectionLabel>
              <Grid items={group.items} />
            </section>
          ))}
        </div>
      ) : (
        <Grid items={gallery.data.items} />
      )}
    </PageContainer>
  );
}

function Grid({ items }: { items: Artifact[] }) {
  const company = useCompany();
  const t = useTranslations("artifacts");
  const remove = useRemoveArtifact(company.id);
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((artifact) => {
        const Icon = ICON[artifact.kind];
        return (
          <li key={artifact.id} className="group flex flex-col overflow-hidden rounded-lg border border-border bg-card">
            {/*
              The preview. Text is shown; bytes are a download — rendering an uploaded file inline is the hole the
              server's own `Content-Disposition: attachment` and sandbox policy exist to close — so an image or a
              file shows its kind's mark on a tinted ground instead.
            */}
            {/*
              A document shows its opening lines too. Every artifact these companies make is a document, so the
              gallery drew the same grey glyph on every card and the Boss said "I have no idea what I'm looking at".
            */}
            {(() => {
              const text = artifact.kind === "text" ? artifact.body : artifact.preview;
              return (
                <div className={cn("relative flex min-h-[112px] flex-col p-3", text ? "bg-card" : "items-center justify-center bg-muted/40")}>
                  {text ? (
                    <p className="line-clamp-5 whitespace-pre-wrap text-[12px] leading-[17px] text-foreground/80" data-testid="artifact-preview">
                      {text}
                    </p>
                  ) : (
                    <Icon className="size-8 text-muted-foreground" aria-hidden />
                  )}
                  <IconButton aria-label={t("remove", { title: artifact.title })} disabled={remove.isPending} onClick={() => remove.mutate(artifact.id)} className="absolute right-2 top-2 bg-card/90 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100">
                    <X />
                  </IconButton>
                </div>
              );
            })()}
            <div className="flex flex-col gap-1.5 border-t border-border p-3">
              <div className="flex items-center gap-2">
                {/*
                  A document opens. The gallery showed twelve real deliverables on a live company and the only link
                  on a card was "View run", which opens the transcript of the run that wrote it. The page named for
                  what the company makes was the one page that would not show it.
                */}
                {artifact.kind === "document" && artifact.documentId && artifact.taskIdentifier ? (
                  <Link href={`/c/${company.slug}/tasks/${artifact.taskIdentifier}?tab=documents&document=${artifact.documentId}`} className="min-w-0 flex-1 truncate text-[13px] font-medium text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary">
                    {artifact.title}
                  </Link>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{artifact.title}</span>
                )}
                <Badge variant="neutral">{t(`kind.${artifact.kind}`)}</Badge>
              </div>
              {artifact.asset ? (
                <a href={artifact.asset.url} download className="truncate text-[12px] text-primary underline">
                  {artifact.asset.filename ?? t("download")}
                </a>
              ) : null}
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                {artifact.taskIdentifier ? (
                  <Link href={`/c/${company.slug}/tasks/${artifact.taskIdentifier}`} className="font-mono hover:underline">
                    {artifact.taskIdentifier}
                  </Link>
                ) : null}
                {artifact.taskTitle ? <span className="min-w-0 truncate">{artifact.taskTitle}</span> : null}
                <span className="ml-auto flex shrink-0 items-center gap-1.5">
                  {artifact.producedByAgentId && artifact.producedByAgentName ? <Identity id={artifact.producedByAgentId} name={artifact.producedByAgentName} size="xs" /> : null}
                  <RelativeTime at={artifact.createdAt} />
                </span>
              </div>
              {/* The reason the gallery exists: the output, one click from the run that made it. */}
              {artifact.producedByRunId && artifact.producedByAgentId ? (
                <Link href={`/c/${company.slug}/agents/${artifact.producedByAgentId}/runs/${artifact.producedByRunId}`} className="self-start text-[12px] text-muted-foreground hover:text-foreground hover:underline">
                  {t("viewRun")}
                </Link>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
