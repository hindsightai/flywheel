"use client";

import Image from "next/image";
import { AgentGlyph } from "@/components/agent-character/agent-glyph";
import { paletteColorForSeed } from "@/components/agent-character/colors";
import { entryStories } from "./entry-stories";
import styles from "./solution-detail.module.css";
import { useState } from "react";
import { ChevronRight, LayoutGrid } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { defaultTeamName, findKind, TaskKey, teamRolesOf, type Solution, type SolutionConnection, type SolutionDelivery, type SolutionTeamChoice } from "@hindsightai/shared";
import { Button, cn } from "@hindsightai/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useHarnesses } from "@/lib/api/harnesses";
import { useCompanies } from "@/lib/api/companies";
import { usePackagePreview, useSolution, useStartSolution } from "@/lib/api/solutions";
import { useKindTools } from "@/lib/api/connector-ways";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { catalogHref, functionHref, teamHref } from "@/components/nav-items";
import { OrganizationBar } from "@/components/catalog/organization-bar";
import { RunsOnLine, type RunsOnChoice } from "@/components/catalog/runs-on";
import { defaultTeamChoice, TeamChoice } from "@/components/catalog/team-choice";
import { PackageOptionsForm, defaultPackageOptions } from "./package-options";
import { NO_CHOICE, StartForm, startInputOf, startReady, type StartChoice } from "@/components/catalog/start-form";
import { ConnectorLogo } from "@/components/connectors/connector-logo";
import { WaysList } from "@/components/connectors/ways-list";

/** The one size of a section heading on this page. */
const H2 = "text-xl font-semibold tracking-tight text-foreground";

/**
 * One catalog entry, before anybody picks it.
 *
 * Outcome and workflow alongside the build form; secondary details expand in place.
 */
export function SolutionDetail({ organizationSlug, solutionKey: routeKey }: { organizationSlug: string; solutionKey: string }) {
  const t = useTranslations("catalog");
  const locale = useLocale();
  const router = useRouter();
  // Next preserves encoded slashes inside a single segment. The API client encodes the key once.
  const solutionKey = routeKey.replace(/%2f/i, "/");
  const solution = useSolution(solutionKey);
  const organizations = useCompanies();
  // The organization in the path. Reading "the first one" answered about the wrong organization.
  const organization = organizations.data?.find((row) => row.slug === organizationSlug) ?? null;
  const functions = useBusinessFunctions(organization?.id ?? "");
  // No organization yet means no teams to offer, so the Team field shows the name alone.
  const teams = useTeams(organization?.id ?? "", { enabled: organization !== null });
  const pick = useStartSolution();
  const [created, setCreated] = useState<{ href: string; title: string; next: string; introduction: boolean } | null>(null);
  // Null until the person touches it, which means the machine's own recommendation.
  const [runsOn, setRunsOn] = useState<RunsOnChoice | null>(null);
  const harnesses = useHarnesses(organization?.id ?? null);
  const canRun = harnesses.data?.items.some(item => item.kind === runsOn?.kind && item.adapter && item.status === "ready") === true;
  // Null until the person touches the Team field, which means the default of section 3.2 of the design.
  const [teamChosen, setTeamChosen] = useState<SolutionTeamChoice | null>(null);
  // The answers of the Start form. Empty until the boss gives one.
  const [startChoice, setStartChoice] = useState<StartChoice>(NO_CHOICE);

  const [packageOptions, setPackageOptions] = useState(defaultPackageOptions);
  const effectiveTeam = teamChosen ?? (solution.data ? defaultTeamChoice(teams.data?.items ?? [], solution.data.identity.category) : null);
  const previewInput = {
    releaseId: solution.data?.catalogPackageId ?? "",
    ...(organization && { companyId: organization.id }),
    ...(effectiveTeam?.kind === "existing" && { teamId: effectiveTeam.teamId }),
    ...packageOptions,
  };
  const preview = usePackagePreview(previewInput);
  const packageReady = !previewInput.releaseId || Boolean(preview.data && !preview.data.blockingIssues.length && !preview.isFetching && !preview.error);

  if (created) {
    return (
      <Shell>
        <OrganizationBar organization={organization} />
        <div role="status">
          <h1 className={H2}>{created.title}</h1>
          <p className="my-3">{created.next}</p>
        </div>
        <Link href={created.href} className="text-info-text underline">
          {t(created.introduction ? "built.openMessage" : "built.openTeam")}
        </Link>
      </Shell>
    );
  }

  if (solution.isPending)
    return (
      <Shell>
        <CardSkeleton />
      </Shell>
    );
  if (solution.error)
    return (
      <Shell>
        <ErrorState error={solution.error} onRetry={solution.refetch} />
      </Shell>
    );
  if (!solution.data)
    return (
      <Shell>
        <EmptyState icon={LayoutGrid} title={t("notFound")} description={t("notFoundDetail")} />
      </Shell>
    );

  const entry: Solution = preview.data?.solution ?? solution.data;
  const story = solutionKey.includes("/") ? undefined : entryStories[entry.key];
  // Every team this organization already built from this solution. It may build another.
  const running = functions.data?.items.filter((fn) => fn.solutionKey === entry.key) ?? [];
  // The install hires the lead only. The lead hires each other role when the work needs it.
  const [lead, ...hires] = teamRolesOf(entry);
  // The slots setup asks for. A suggested slot is not one of them: the lead raises that one later.
  const connections = entry.startingWork.connections.filter((slot) => slot.level !== "suggested");
  const teamOptions = organization ? (teams.data?.items ?? []) : [];
  const team = teamChosen ?? defaultTeamChoice(teamOptions, entry.identity.category);
  // A new team needs a name. The button waits until the field holds one.
  const teamNamed = team.kind === "existing" || (team.name.trim() !== "" && (!team.taskKey || TaskKey.safeParse(team.taskKey).success));
  // Spec section 8: the line counts only what blocks the start. A question is a field of the form, so only a job
  // that blocks counts. The button waits for the boss's words only on an entry that asks what the team should do.
  const blockingJobs = entry.startingWork.jobs.filter((job) => job.blocks);
  const asks = blockingJobs.length;
  const ready = startReady(entry, startChoice);
  // The read slots only. A delivery is a home the lead picks in the plan, so setup makes no task for it.
  // No tool holds the start, so each one can come later.
  const later = connections.length;
  const mayBeSuggested = entry.startingWork.connections.some((slot) => slot.level === "suggested");
  const homes = entry.deliveries.length;
  // Media parity, Task B2: the roles that run programs on this machine. The install grants each one code access.
  const codeRoles = entry.roles.filter((role) => role.codeAccess === true).map((role) => role.name);

  // The button waits until the organization in the path is known, so the pick always names it.
  const start = () => {
    if (!organization || !packageReady || !canRun) return;
    const teamName = team.kind === "new" ? team.name.trim() : (teamOptions.find((row) => row.id === team.teamId)?.name ?? "");
    const firstStep = entry.gettingStarted[0];
    const storageKey="catalog-start:"+organization.id+":"+entry.key+":"+JSON.stringify([runsOn,team,startChoice,previewInput.releaseId,packageOptions]);
    const deliveryKey=sessionStorage.getItem(storageKey)??crypto.randomUUID();sessionStorage.setItem(storageKey,deliveryKey);
    pick.mutate(
      { organizationId: organization.id, key: entry.key, ...(preview.data && { plan: { ...previewInput, previewDigest: preview.data.digest, requestKey: deliveryKey } }), input: { deliveryKey,name: "", harness: runsOn, team: team.kind === "new" ? { ...team, name: team.name.trim() } : team, ...startInputOf(entry, startChoice) } },
      {
        onError: () => { if (previewInput.releaseId) void preview.refetch(); },
        onSuccess: (made) => {
          sessionStorage.removeItem(storageKey);
          const displayName = teamName && made.teamTaskKey ? `${teamName} (${made.teamTaskKey})` : teamName;
          const introduction = team.kind === "existing" && !!made.introductionTaskId;
          const href = made.assignmentIdentifier ? `/c/${made.organizationSlug}/tasks/${made.assignmentIdentifier}` : introduction
            ? `/c/${made.organizationSlug}/inbox?view=messages&item=${made.introductionTaskId}`
            : teamHref(made.organizationSlug, made.teamSlug);
          setCreated({
            href,
            introduction,
            title: team.kind === "existing" ? t("built.added", { team: teamName }) :
              displayName ? t("built.title", { team: displayName }) : t("built.titlePlain"),
            next: made.assignmentIdentifier ? t("built.assignment", { lead: lead!.title }) : firstStep ? t("built.firstStep", { lead: lead!.title, goal: firstStep.goal }) : t("built.plan", { lead: lead!.title }),
          });
          router.push(href);
        },
      },
    );
  };

  return (
    <Shell>
      <OrganizationBar organization={organization} />
      <nav aria-label={t("breadcrumb")} className="mt-6 flex flex-wrap items-center gap-1 text-sm">
        <Link href={catalogHref(organizationSlug)} className="inline-flex min-h-11 items-center text-info-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-0">
          {t("solutions")}
        </Link>
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
        <Link href={catalogHref(organizationSlug, entry.identity.category)} className="inline-flex min-h-11 items-center text-info-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-0">
          {t(`category.${entry.identity.category}`)}
        </Link>
      </nav>

      <header className={styles.hero} data-entry={entry.key}>
        <div className={styles.heroCopy}>
          <h1>{entry.identity.name}</h1>
          <p>{entry.identity.oneLine}</p>
        </div>
        {story && <div className={styles.art}><Image src={`/catalog/${entry.key}.webp`} fill sizes="(max-width: 700px) 38vw, 500px" alt="" loading="eager" /></div>}
      </header>

      <div className={styles.layout}>
        <section className={styles.setup} aria-labelledby="build-team-heading">
          <h2 id="build-team-heading" className={H2}>{t("buildHeading")}</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">{t("leadIntro")}</p>
          <TeamChoice teams={teamOptions} defaultName={defaultTeamName(entry.identity.category)} value={team} onChange={setTeamChosen} />
          {preview.data && <PackageOptionsForm plan={preview.data} value={packageOptions} onChange={setPackageOptions} />}
          {preview.error && <div role="alert">{preview.error.message} <button type="button" onClick={() => void preview.refetch()}>{t("packages.retry")}</button></div>}
          <StartForm entry={entry} value={startChoice} onChange={setStartChoice} />
          <section className="border-y border-border py-3" aria-label={t("runsOn.label")}>
            <RunsOnLine companyId={organization?.id ?? ""} value={runsOn} onChange={setRunsOn} roleModels={entry.roles.flatMap((role) => role.models)} />
          </section>
          {asks > 0 && <div className="text-sm">
            <p className="font-medium">{t("setupNeeds", { asks })}</p>
            <ul data-testid="setup-items">{blockingJobs.map((job) => <li key={job.key}>{t("setupAsk", { title: job.title })}</li>)}</ul>
          </div>}
          {codeRoles.length > 0 && <p className="text-sm text-muted-foreground">{t("runsPrograms", { roles: new Intl.ListFormat(locale, { type: "conjunction" }).format(codeRoles), count: codeRoles.length })}</p>}
          {canRun && entry.firstOutputWithin && <p className="text-sm text-muted-foreground">{t("firstOutput", { when: entry.firstOutputWithin })}</p>}
          {pick.error && <p role="alert" className="text-sm text-destructive">{pick.error.message}</p>}
          <Button className="h-11 w-full text-sm" disabled={!organization || !teamNamed || !canRun || !ready || !packageReady || pick.isPending} onClick={start}>
            {pick.isPending ? t("settingUp") : t("setUpThisProcess")}
          </Button>
          {asks === 0 && canRun && ready && <p className="text-center text-xs text-muted-foreground">{t("setupNeedsNothing")}</p>}
          {!ready && <p className="text-sm text-muted-foreground">{t("start.wantMissing")}</p>}
          {running.length > 0 && <p className="text-sm text-muted-foreground"><span>{t("alreadyRunning", { count: running.length })}</span> · <Link className="text-info-text underline" href={functionHref(organization?.slug ?? "", running[0]!.slug)}>{t("goToExisting", { count: running.length })}</Link></p>}
        </section>
        <div className={styles.story}>
          <section>
            <h2 className={H2}>{story?.heading ?? t("workflowHeading")}</h2>
            <ol className={styles.steps}>
              {(story?.steps ?? entry.steps.map((step) => [step.name, step.description] as const)).map(([title, description]) => (
                <li key={title}><h3 className="font-semibold">{title}</h3><p>{description}</p></li>
              ))}
            </ol>
          </section>
          <section className="mt-7 border-t border-border pt-5">
            <h2 className={H2}>{t("whoDoesTheWork")}</h2>
            <div className="my-4 flex items-center gap-3">
              <AgentGlyph color={paletteColorForSeed(lead!.key)} size={48} />
              <div><strong>{lead!.title}</strong><p className="text-sm text-muted-foreground">{t("teamLead")}</p></div>
            </div>
            {hires.length > 0 && <details className={styles.disclosure}>
              <summary>{t("hiresHeading", { lead: lead!.title })}</summary>
              <ul className="space-y-2 pb-3 text-sm" aria-label={t("leadCanHire")}>{hires.map((role) => <li key={role.key}><strong>{role.title}</strong> · {role.job}</li>)}</ul>
              <p>{t("nobodyHired")}</p>
            </details>}
            {entry.reports.length > 0 && <details className={styles.disclosure}>
              <summary>{t("reportsHeading")}</summary>
              <ul className="space-y-3 pb-4">{entry.reports.map((report) => <li key={report.name} data-testid="solution-number"><h3 className="text-sm font-semibold">{report.name}</h3><p className="text-sm text-muted-foreground">{report.does}</p></li>)}</ul>
            </details>}
          </section>
          {/* What the team connects: each read slot by kind, with the tools of the kind. Then the homes the lead picks. */}
          {connections.length + entry.deliveries.length > 0 || mayBeSuggested ? (
            <details className={styles.disclosure}>
              <summary>
                {t("connectsHeading")}
              </summary>
              {later > 0 && <p>{t("setupLater", { count: later })}</p>}
              {homes > 0 && <p>{t("homesLine", { homes })}</p>}
              <p>{t("connectsDetail")}</p>
              {mayBeSuggested ? <p className="mt-1 max-w-[70ch] text-sm leading-relaxed text-muted-foreground">{t("connectsSuggested")}</p> : null}
              <ul className="mt-4 divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                {connections.map((slot) => (
                  <ReadSlot key={slot.key} slot={slot} companyId={organization?.id ?? null} t={t} />
                ))}
                {entry.deliveries.map((delivery) => (
                  <DeliveryRow key={delivery.key} delivery={delivery} t={t} />
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      </div>
    </Shell>
  );
}

/** The page's own frame. The catalog has no rail, and neither does one process inside it. */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-background">
      <div className="mx-auto w-full max-w-[1188px] px-4 py-6 sm:px-6 sm:py-8">{children}</div>
    </div>
  );
}

/**
 * One read slot. Part of the work needs a required slot, and no slot holds the start. A recommended one is optional:
 * the row says what it unlocks and what the team does until the person connects it. The page draws no Connect button: nothing is installed
 * yet. With no organization, the slot shows the kind alone. The page lists no suggested slot.
 */
function ReadSlot({ slot, companyId, t }: { slot: SolutionConnection; companyId: string | null; t: ReturnType<typeof useTranslations<"catalog">> }) {
  const tools = useKindTools(companyId ?? "", slot.kind, slot.suggested, { enabled: companyId !== null });
  const label = findKind(slot.kind)?.label ?? slot.label;
  const optional = slot.level !== "required";
  return (
    <li data-testid={`read-slot-${slot.key}`} className="p-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-base font-semibold text-foreground">{label}</h3>
        <span className={cn("text-sm", optional ? "text-muted-foreground" : "font-medium text-foreground")}>{optional ? t("levelRecommended") : t("levelRequired")}</span>
      </div>
      <p className="mt-1.5 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{slot.purpose}</p>
      {optional ? (
        <>
          <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{t("slotUnlocks", { unlocks: slot.unlocks })}</p>
          {slot.fallback.trim() ? <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{t("slotFallback", { fallback: slot.fallback })}</p> : null}
        </>
      ) : null}
      {companyId !== null && tools.data ? (
        <ul className="mt-4 flex flex-col gap-4">
          {tools.data.tools.map((tool) => (
            <li key={tool.identity} className="flex flex-col gap-2">
              <div className="flex items-center gap-2.5">
                <ConnectorLogo slug={tool.identity} name={tool.name} logo={tool.logo} size={24} />
                <span className="text-sm font-medium text-foreground">{tool.name}</span>
              </div>
              <WaysList tool={tool} />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** One home for the work. The lead picks the tool in the plan, so the row names the kind and no tool. */
function DeliveryRow({ delivery, t }: { delivery: SolutionDelivery; t: ReturnType<typeof useTranslations<"catalog">> }) {
  return (
    <li data-testid={`delivery-${delivery.key}`} className="p-5">
      <h3 className="text-base font-semibold text-foreground">{delivery.label}</h3>
      <p className="mt-1.5 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{t("deliveryLine", { kind: delivery.kinds.map((kind) => findKind(kind)?.label ?? kind).join(" or ") })}</p>
      <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{delivery.purpose}</p>
      <p className="mt-1 max-w-[65ch] text-sm leading-relaxed text-muted-foreground">{t("deliveryFallback")}</p>
    </li>
  );
}
