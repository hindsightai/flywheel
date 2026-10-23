"use client";

import { useState } from "react";
import { GitBranch } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { SkillSource } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Input, Label } from "@hindsight-os/ui";
import { useCreateSkillSource, useDeleteSkillSource, useRefreshSkillSource, useSkillSources } from "@/lib/api/skills";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { SkillsLayout } from "@/components/skills/skills-layout";
import { useCompany } from "@/components/company-context";
import { Disclosure } from "@/components/disclosure";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";

/**
 * The git repositories skills are pulled from.
 *
 * The credential is a vault key and nothing on this page ever shows a value: the form asks for the *name* of
 * a secret, and the secret itself is entered on the vault page like every other one.
 */
export function SkillSourcesPage() {
  const company = useCompany();
  const t = useTranslations("skills.sourcePage");
  const ts = useTranslations("skills");
  const sources = useSkillSources(company.id);
  const create = useCreateSkillSource(company.id);
  const [name, setName] = useState("");
  const [remoteUrl, setRemoteUrl] = useState("");
  const [branch, setBranch] = useState("main");
  const [subpath, setSubpath] = useState("");
  const [credentialKey, setCredentialKey] = useState("");
  const items = sources.data?.items ?? [];

  return (
    <PageContainer>
      <PageHeader title={ts("title")} titleHref={`/c/${company.slug}/skills`} crumbs={[{ label: t("title") }]} />
      <SkillsLayout section="sources">
        <div className="flex flex-col gap-6">
      <Card>
        <CardContent className="p-[21px]">
          <Disclosure label={t("add")}>
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!name.trim() || !remoteUrl.trim() || create.isPending) return;
                create.mutate(
                  { name: name.trim(), remoteUrl: remoteUrl.trim(), branch: branch.trim() || "main", subpath: subpath.trim(), credentialKey: credentialKey.trim() === "" ? null : credentialKey.trim() },
                  {
                    onSuccess: () => {
                      setName("");
                      setRemoteUrl("");
                      setSubpath("");
                      setCredentialKey("");
                      toast.success(t("added"));
                    },
                  },
                );
              }}
            >
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex min-w-[160px] flex-col gap-1.5">
                  <Label htmlFor="source-name">{t("name")}</Label>
                  <Input id="source-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
                </div>
                <div className="flex min-w-[260px] flex-1 flex-col gap-1.5">
                  <Label htmlFor="source-url">{t("remoteUrl")}</Label>
                  <Input id="source-url" value={remoteUrl} onChange={(event) => setRemoteUrl(event.target.value)} placeholder="https://github.com/acme/skills.git" maxLength={500} />
                </div>
              </div>
              <p className="text-[12px] text-muted-foreground">{t("remoteHint")}</p>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex w-[140px] flex-col gap-1.5">
                  <Label htmlFor="source-branch">{t("branch")}</Label>
                  <Input id="source-branch" value={branch} onChange={(event) => setBranch(event.target.value)} maxLength={100} />
                </div>
                <div className="flex w-[180px] flex-col gap-1.5">
                  <Label htmlFor="source-subpath">{t("subpath")}</Label>
                  <Input id="source-subpath" value={subpath} onChange={(event) => setSubpath(event.target.value)} maxLength={200} />
                </div>
                <div className="flex w-[200px] flex-col gap-1.5">
                  <Label htmlFor="source-credential">{t("credentialKey")}</Label>
                  <Input id="source-credential" value={credentialKey} onChange={(event) => setCredentialKey(event.target.value.toUpperCase())} placeholder="GIT_TOKEN" maxLength={64} />
                </div>
                <div className="flex-1" />
                <Button type="submit" variant="default" disabled={!name.trim() || !remoteUrl.trim() || create.isPending}>
                  {t("addSubmit")}
                </Button>
              </div>
              <p className="text-[12px] text-muted-foreground">{t("credentialHint")}</p>
            </form>
          </Disclosure>
        </CardContent>
      </Card>

      {sources.isError ? <ErrorState error={sources.error} onRetry={() => void sources.refetch()} /> : null}
      {sources.isPending ? <CardSkeleton /> : null}
      {sources.isSuccess && items.length === 0 ? <EmptyState icon={GitBranch} title={t("empty")} description={t("subtitle")} /> : null}
      <ul className="flex flex-col gap-2">
        {items.map((source) => (
          <SourceRow key={source.id} source={source} />
        ))}
      </ul>
        </div>
      </SkillsLayout>
    </PageContainer>
  );
}

function SourceRow({ source }: { source: SkillSource }) {
  const company = useCompany();
  const t = useTranslations("skills.sourcePage");
  const refresh = useRefreshSkillSource(company.id);
  const remove = useDeleteSkillSource(company.id);
  return (
    <li className="flex flex-col gap-1 rounded-[12px] border border-border bg-card px-[17px] py-3" data-testid={`source-${source.id}`}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-[13px] font-medium text-foreground">{source.name}</span>
        <span className="font-mono text-[11px] text-muted-foreground">{source.remoteUrl}</span>
        <Badge variant="neutral">{source.branch}</Badge>
        {source.credentialKey ? <Badge variant="neutral">{source.credentialKey}</Badge> : null}
        <div className="flex-1" />
        <Button variant="outline" size="sm" disabled={refresh.isPending} onClick={() => refresh.mutate(source.id, { onSuccess: (result) => toast[result.lastError ? "error" : "success"](result.lastError ?? t("refreshed")) })}>
          {t("refresh")}
        </Button>
        <Button variant="outline" size="sm" disabled={remove.isPending} onClick={() => remove.mutate(source.id, { onSuccess: () => toast.success(t("removed")) })}>
          {t("remove")}
        </Button>
      </div>
      <p className="text-[12px] text-muted-foreground" data-testid="source-status">
        {source.lastRefreshedAt ? `${t("lastRefreshed", { when: formatDateTime(source.lastRefreshedAt) })} · ${t("skillCount", { count: source.skillCount })}` : t("never")}
        {source.lastError ? ` · ${t("error", { error: source.lastError })}` : ""}
      </p>
    </li>
  );
}
