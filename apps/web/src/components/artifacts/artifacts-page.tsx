"use client";

import { useState } from "react";
import { FileText, Image as ImageIcon, Images, Paperclip, Type, Video, X, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { ARTIFACT_KINDS, type Artifact, type ArtifactKind } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, IconButton, Input, cn } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useArtifacts, useRemoveArtifact } from "@/lib/api/artifacts";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";

const ICON: Record<ArtifactKind, LucideIcon> = { image: ImageIcon, video: Video, document: FileText, text: Type, file: Paperclip };

/**
 * Everything the agents produced.
 *
 * The inventory calls this "the visible output of the whole system", and that is the design brief: a person
 * who wants to know whether any of this is working looks at what came out, not at a run log. So every card
 * links to the task it came from and, where there is one, the run that made it.
 */
export function ArtifactsPage() {
  const company = useCompany();
  const t = useTranslations("artifacts");
  const [kinds, setKinds] = useState<ArtifactKind[]>([]);
  const [search, setSearch] = useState("");
  const [grouped, setGrouped] = useState(true);
  const gallery = useArtifacts(company.id, { kinds, search });

  const toggleKind = (kind: ArtifactKind) => setKinds((current) => (current.includes(kind) ? current.filter((k) => k !== kind) : [...current, kind]));

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      <div className="flex flex-wrap items-center gap-2">
        <Button variant={kinds.length === 0 ? "secondary" : "ghost"} size="sm" onClick={() => setKinds([])} aria-pressed={kinds.length === 0}>
          {t("all")}
        </Button>
        {ARTIFACT_KINDS.map((kind) => (
          <Button key={kind} variant={kinds.includes(kind) ? "secondary" : "ghost"} size="sm" onClick={() => toggleKind(kind)} aria-pressed={kinds.includes(kind)}>
            {t(`kind.${kind}`)}
          </Button>
        ))}
        <div className="flex-1" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("searchPlaceholder")} aria-label={t("search")} className="h-8 w-[200px]" />
        <Button variant="ghost" size="sm" onClick={() => setGrouped((value) => !value)} aria-pressed={grouped}>
          {grouped ? t("ungroup") : t("group")}
        </Button>
      </div>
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
              <h2 className="flex items-baseline gap-2 text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">
                {group.taskIdentifier ? (
                  <Link href={`/c/${company.slug}/tasks/${group.taskIdentifier}`} className="font-mono text-foreground hover:underline">
                    {group.taskIdentifier}
                  </Link>
                ) : (
                  <span>{t("noTask")}</span>
                )}
                <span className="normal-case tracking-normal">{group.taskTitle}</span>
                <span className="tabular-nums">{t("count", { count: group.count })}</span>
              </h2>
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
          <li key={artifact.id}>
            <Card>
              <CardContent className="flex flex-col gap-2 p-4">
                <div className="flex items-start gap-2">
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">{artifact.title}</span>
                  <IconButton aria-label={t("remove", { title: artifact.title })} disabled={remove.isPending} onClick={() => remove.mutate(artifact.id)}>
                    <X />
                  </IconButton>
                </div>
                {/*
                  Text is shown; bytes are a download. Rendering an uploaded file inline is the hole the
                  server's own `Content-Disposition: attachment` and sandbox policy exist to close.
                */}
                {artifact.kind === "text" && artifact.body ? (
                  <p className={cn("line-clamp-3 whitespace-pre-wrap text-[12px] leading-[17px] text-muted-foreground")}>{artifact.body}</p>
                ) : null}
                {artifact.asset ? (
                  <a href={artifact.asset.url} download className="truncate text-[12px] text-primary underline">
                    {artifact.asset.filename ?? t("download")}
                  </a>
                ) : null}
                <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
                  <Badge variant="neutral">{t(`kind.${artifact.kind}`)}</Badge>
                  {artifact.producedByAgentName ? <span className="truncate">{artifact.producedByAgentName}</span> : null}
                  <div className="flex-1" />
                  {/* The reason the gallery exists: the output, one click from the run that made it. */}
                  {artifact.producedByRunId ? (
                    <Link href={`/c/${company.slug}/activity`} className="shrink-0 text-primary hover:underline">
                      {t("viewRun")}
                    </Link>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}
