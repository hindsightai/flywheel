"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { ToolScope } from "@hindsight-os/shared";
import { Button, Checkbox, Label, SectionLabel } from "@hindsight-os/ui";
import { useErrorToast } from "@/lib/api/errors";
import { useCompany } from "@/components/company-context";
import { Link } from "@/i18n/navigation";
import { useTeams } from "@/lib/api/teams";
import { usePutToolScope, useToolScopes } from "@/lib/api/tool-access";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";

/**
 * Who can use each tool of a connection.
 *
 * The scope is per tool. A direct connection holds one tool. A Composio or Arcade connection holds many, and each
 * one has its own checkbox. Every agent in the organization can use a tool until the person picks teams for it.
 * With `identity`, only that tool shows. The connect task shows the tool it just connected.
 */
export function ConnectionScope({ companyId, connectionId, identity, readOnly = false }: { companyId: string; connectionId: string; identity?: string | undefined; readOnly?: boolean }) {
  const t = useTranslations("connectors.scope");
  const scopes = useToolScopes(companyId, connectionId);
  const teams = useTeams(companyId);

  if (scopes.isPending) return <TableSkeleton rows={2} />;
  if (scopes.error) return <ErrorState error={scopes.error} onRetry={() => void scopes.refetch()} />;
  if (teams.error) return <ErrorState error={teams.error} onRetry={() => void teams.refetch()} />;
  const shown = identity ? scopes.data.filter((scope) => scope.identity === identity) : scopes.data;
  if (shown.length === 0) return null;
  const many = shown.length > 1;
  return (
    <section aria-labelledby="connection-scope" className="flex flex-col gap-3">
      <SectionLabel id="connection-scope">{t("title")}</SectionLabel>
      <ul className="flex flex-col gap-2">
        {shown.map((scope) => (
          <ScopeRow key={scope.identity} companyId={companyId} connectionId={connectionId} scope={scope} readOnly={readOnly} showName={many} teams={teams.data?.items ?? []} />
        ))}
      </ul>
    </section>
  );
}

function ScopeRow({ companyId, connectionId, scope, showName, teams, readOnly }: { companyId: string; connectionId: string; scope: ToolScope; showName: boolean; readOnly: boolean; teams: { id: string; name: string; slug: string }[] }) {
  const t = useTranslations("connectors.scope");
  const company = useCompany();
  const toastError = useErrorToast();
  const put = usePutToolScope(companyId, connectionId);
  const [everyAgent, setEveryAgent] = useState(scope.scope === "organization");
  const [teamIds, setTeamIds] = useState<string[]>(scope.teamIds);
  const changed = everyAgent !== (scope.scope === "organization") || (!everyAgent && [...teamIds].sort().join() !== [...scope.teamIds].sort().join());
  // A scope of teams needs one team. The server refuses an empty one, so the button waits.
  const canSave = changed && (everyAgent || teamIds.length > 0) && !put.isPending;
  const id = (suffix: string) => `scope-${connectionId}-${scope.identity}-${suffix}`;

  const save = () =>
    put.mutate(
      { identity: scope.identity, body: everyAgent ? { scope: "organization", teamIds: [] } : { scope: "teams", teamIds } },
      {
        onSuccess: () => toast.success(everyAgent ? t("savedEveryAgent", { name: scope.name }) : t("saved", { name: scope.name, count: teamIds.length })),
        onError: (err) => toastError(err),
      },
    );

  return (
    <li data-testid={`tool-scope-${scope.name}`} className="flex flex-col gap-3 rounded-[12px] border border-border/60 bg-card px-4 py-3">
      {showName ? <span className="text-[14px] font-medium text-foreground">{scope.name}</span> : null}
      <div className="flex items-center gap-2">
        <Checkbox disabled={readOnly} id={id("every")} checked={everyAgent} onCheckedChange={(next) => setEveryAgent(next === true)} />
        <Label htmlFor={id("every")} className="text-[13px] text-foreground">
          {t("everyAgent")}
        </Label>
      </div>
      {everyAgent ? null : (
        <div className="flex flex-col gap-2 pl-6">
          <p className="text-[12px] text-muted-foreground">{t("teamsHint")}</p>
          {teams.map((team) => (
            <div key={team.id} className="flex items-center gap-2">
              <Checkbox disabled={readOnly} id={id(team.id)} checked={teamIds.includes(team.id)} onCheckedChange={(next) => setTeamIds((prev) => (next === true ? [...prev, team.id] : prev.filter((teamId) => teamId !== team.id)))} />
              <Label htmlFor={id(team.id)} className="sr-only">{team.name}</Label>
              <Link href={`/c/${company.slug}/teams/${team.slug}`} className="text-sm hover:underline">{team.name}</Link>
            </div>
          ))}
        </div>
      )}
      {!readOnly && <div className="flex flex-wrap items-center justify-end gap-2">
        {changed && <span className="text-sm">{everyAgent ? t("effectAll") : t("effectTeams", { count: teamIds.length })}</span>}
        <Button size="sm" disabled={!canSave} onClick={save}>
          {t("save")}
        </Button>
      </div>}
    </li>
  );
}
