"use client";

import { useState } from "react";
import { BookOpen, Star } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Skill } from "@hindsight-os/shared";
import { Badge, Button, Identity, SectionLabel, Switch, Toolbar } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useTeams } from "@/lib/api/teams";
import { useCatalogPreview, useCreateSkill, useInstallCatalog, useInstallSkill, useInstallUpdate, usePatchSkill, useSkillCatalog, useSkills, useStarSkill } from "@/lib/api/skills";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { SkillsLayout } from "@/components/skills/skills-layout";

type Tab = "installed" | "discover";
type Sort = "agents" | "stars" | "name";

/**
 * The skills page: Installed and Discover, as the live instance's own sub-nav has them.
 *
 * Every card says who has it. "Given to 25 agents" is the line that matters: a skill nobody has is a
 * document, and the card has to say which.
 */
export function SkillsPage({ tab = "installed" }: { tab?: Tab }) {
  const company = useCompany();
  const t = useTranslations("skills");
  const skills = useSkills(company.id);
  const installAll = useInstallCatalog(company.id);
  const create = useCreateSkill(company.id);
  const [sort, setSort] = useState<Sort>("agents");
  const items = [...(skills.data?.items ?? [])].sort((a, b) => (sort === "agents" ? b.agentCount - a.agentCount : sort === "stars" ? b.starCount - a.starCount : a.slug.localeCompare(b.slug)));
  const groups = useTeamGroups(company.id, items);

  return (
    <PageContainer>
      <PageHeader
        title={t("title")}
        actions={
          <Button
            size="sm"
            disabled={create.isPending}
            onClick={() =>
              create.mutate(
                { files: [{ path: "SKILL.md", body: `---\nname: new-skill-${Date.now().toString(36).slice(-4)}\ndescription: Say what this skill is for.\n---\n\n# New skill\n\nWrite the instructions here.\n` }] },
                { onSuccess: (made) => toast.success(t("created"), { action: { label: t("studio"), onClick: () => (window.location.href = `/c/${company.slug}/skills/studio/${made.id}`) } }) },
              )
            }
          >
            {t("newSkill")}
          </Button>
        }
      />
      <SkillsLayout section={tab}>
        <div className="flex flex-col gap-4">
      {tab === "installed" ? (
        <Toolbar>
          <span className="text-[12px] text-muted-foreground">{t("sortLabel")}</span>
          <Toolbar.Segment aria-label={t("sortLabel")}>
            {(["agents", "stars", "name"] as Sort[]).map((option) => (
              <Button key={option} variant="ghost" size="sm" className="h-full rounded-none px-3 text-[12px] data-[active=true]:bg-accent data-[active=true]:text-foreground" data-active={sort === option} aria-pressed={sort === option} onClick={() => setSort(option)}>
                {t(option === "agents" ? "sortAgents" : option === "stars" ? "sortStars" : "sortName")}
              </Button>
            ))}
          </Toolbar.Segment>
        </Toolbar>
      ) : null}
      {tab === "discover" ? (
        <Discover />
      ) : (
        <>
          {skills.isError ? <ErrorState error={skills.error} onRetry={() => void skills.refetch()} /> : null}
          {skills.isPending ? <CardSkeleton /> : null}
          {skills.isSuccess && items.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title={t("empty")}
              description={t("emptyHint")}
              action={
                <Button variant="default" disabled={installAll.isPending} onClick={() => installAll.mutate(undefined, { onSuccess: () => toast.success(t("installedAll")) })}>
                  {t("installAll")}
                </Button>
              }
            />
          ) : null}
          {groups.map((group) => (
            <section key={group.key} data-testid={`skill-group-${group.key}`} className="flex flex-col gap-3">
              {group.name ? <SectionLabel count={group.items.length}>{group.name}</SectionLabel> : null}
              <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {group.items.map((skill) => (
                  <SkillCard key={skill.id} skill={skill} />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
        </div>
      </SkillsLayout>
    </PageContainer>
  );
}

/**
 * The skills by the team that owns them, teams by name, with the organization skills last. Two teams can each have a
 * skill of one slug, so the team heading tells the copies apart. With no team skill, the page has one group and no
 * heading.
 */
function useTeamGroups(companyId: string, items: readonly Skill[]): { key: string; name: string | null; items: Skill[] }[] {
  const t = useTranslations("skills");
  const anyTeam = items.some((skill) => skill.teamId !== null);
  const teams = useTeams(companyId, { enabled: anyTeam });
  if (!anyTeam) return items.length > 0 ? [{ key: "organization", name: null, items: [...items] }] : [];
  const nameOf = new Map((teams.data?.items ?? []).map((team) => [team.id, team.name]));
  const byTeam = new Map<string, Skill[]>();
  for (const skill of items) {
    const key = skill.teamId ?? "organization";
    byTeam.set(key, [...(byTeam.get(key) ?? []), skill]);
  }
  const teamGroups = [...byTeam.entries()]
    .filter(([key]) => key !== "organization")
    // The heading waits for the team list. A team id is no name for a person.
    .map(([key, list]) => ({ key, name: nameOf.get(key) ?? null, items: list }))
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
  const organization = byTeam.get("organization");
  return organization ? [...teamGroups, { key: "organization", name: t("organizationGroup"), items: organization }] : teamGroups;
}

function SkillCard({ skill }: { skill: Skill }) {
  const company = useCompany();
  const t = useTranslations("skills");
  const patch = usePatchSkill(company.id);
  const star = useStarSkill(company.id);
  const update = useInstallUpdate(company.id);
  return (
    <li data-testid={`skill-${skill.id}`} className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <Identity id={skill.id} name={skill.slug} plain size="md" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/c/${company.slug}/skills/studio/${skill.id}`} className="font-mono text-[13px] font-medium text-foreground hover:underline">
              {skill.slug}
            </Link>
            <Badge variant="neutral">{t(`origin.${skill.origin}`)}</Badge>
            {skill.builtIn ? <Badge variant="neutral">{t("builtIn")}</Badge> : null}
            {skill.updateAvailable ? <Badge variant="warning">{t("updateAvailable")}</Badge> : null}
            {skill.edited ? <Badge variant="neutral">{t("changedHere")}</Badge> : null}
          </div>
          <p className="text-[13px] text-muted-foreground">{skill.description}</p>
        </div>
        {skill.builtIn ? null : <Switch checked={skill.enabled} aria-label={skill.enabled ? t("off") : t("on")} onCheckedChange={(enabled) => patch.mutate({ skillId: skill.id, enabled })} />}
      </div>
      <div className="flex flex-wrap items-center gap-3 pl-11 text-[12px] text-muted-foreground">
        <span data-testid="skill-agents">{skill.builtIn ? t("everyAgent") : t("enabledFor", { count: skill.agentCount })}</span>
        <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" aria-label={skill.starred ? t("unstar") : t("star")} onClick={() => star.mutate({ skillId: skill.id, on: !skill.starred })}>
          <Star className={skill.starred ? "size-3.5 fill-current" : "size-3.5"} aria-hidden />
          {/*
            The count only once there is one. Every card on a live company read "0 stars", which is a number
            nobody has set rather than a reading, and the mark itself is the control: the label on the button
            already says Star or Unstar.
          */}
          {skill.starCount > 0 ? t("stars", { count: skill.starCount }) : null}
        </button>
        {skill.tags.map((tag) => (
          <Badge key={tag} variant="neutral">
            {tag}
          </Badge>
        ))}
        <div className="flex-1" />
        {skill.updateAvailable ? (
          <Button variant="outline" size="sm" disabled={update.isPending} onClick={() => update.mutate(skill.id, { onSuccess: () => toast.success(t("updated")) })}>
            {t("update")}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

/** What could be installed, from the shipped catalog and every source, each marked installed or behind. */
function Discover() {
  const company = useCompany();
  const t = useTranslations("skills");
  const catalog = useSkillCatalog(company.id);
  const install = useInstallSkill(company.id);
  const [reading, setReading] = useState<{ slug: string; sourceId: string | null } | null>(null);
  const preview = useCatalogPreview(company.id, reading?.slug ?? null, reading?.sourceId ?? null);
  const items = catalog.data?.items ?? [];
  return (
    <>
      {catalog.isPending ? <CardSkeleton /> : null}
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {items.map((entry) => (
          <li key={`${entry.sourceId ?? "shipped"}-${entry.slug}`} data-testid={`catalog-${entry.slug}`}>
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Identity id={`${entry.sourceId ?? "shipped"}:${entry.slug}`} name={entry.slug} plain size="sm" />
                  <span className="font-mono text-[13px] font-medium text-foreground">{entry.slug}</span>
                  <Badge variant="neutral">{entry.sourceName ?? t("origin.catalog")}</Badge>
                  {entry.installed ? <Badge variant="success">{t("installedPill")}</Badge> : null}
                  {entry.updateAvailable ? <Badge variant="warning">{t("updateAvailable")}</Badge> : null}
                </div>
                <p className="text-[13px] text-muted-foreground">{entry.description}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => setReading({ slug: entry.slug, sourceId: entry.sourceId })}>
                    {t("preview")}
                  </Button>
                  {!entry.installed ? (
                    <Button variant="default" size="sm" disabled={install.isPending} onClick={() => install.mutate({ slug: entry.slug, sourceId: entry.sourceId, agentIds: [] })}>
                      {t("install")}
                    </Button>
                  ) : null}
                </div>
                {reading?.slug === entry.slug && reading.sourceId === entry.sourceId && preview.data ? (
                  <pre className="overflow-x-auto rounded-md bg-muted/40 p-3 font-mono text-[11px] text-foreground" data-testid="catalog-preview">
                    {preview.data.files.find((file) => file.path === "SKILL.md")?.body}
                  </pre>
                ) : null}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

