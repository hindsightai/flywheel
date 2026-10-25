"use client";

import { useState } from "react";
import { Globe, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { LOCAL_BROWSER_IDENTITY, LOCAL_BROWSER_METHOD, type CompanyBrowser } from "@hindsight-os/shared";
import { Button, Card, Input, Label } from "@hindsight-os/ui";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { BrowserSettingsSection, browserProviderOf } from "@/components/connectors/browser-settings-section";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { TaskBrowserPanel } from "@/components/tasks/task-browser-panel";
import { useCompanyBrowsers, useOpenBrowser, isLiveBrowser } from "@/lib/api/browsers";
import { useConnectConnector } from "@/lib/api/connectors";
import { useToolConnections } from "@/lib/api/tool-access";

/**
 * The browser, on a page.
 *
 * Whatever is open is on screen and usable: the person clicks and types in it as they would in any browser, and
 * the agents reuse the logins it keeps. Nothing else leads the page. The settings sit at the bottom, closed,
 * because a person comes here to use a browser rather than to configure one.
 */
export function BrowserPage() {
  const company = useCompany();
  const t = useTranslations("browsers.page");
  const connections = useToolConnections(company.id);
  const connection = (connections.data ?? []).find((row) => browserProviderOf(row) !== null) ?? null;

  if (connections.isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <TableSkeleton rows={3} />
      </PageContainer>
    );
  }
  if (connections.error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <ErrorState error={connections.error} onRetry={() => void connections.refetch()} />
      </PageContainer>
    );
  }
  if (connection === null) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <SetUpBrowser companyId={company.id} />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader title={t("title")} actions={<OpenBrowser companyId={company.id} />} />
      <Live companyId={company.id} />
      <details className="rounded-lg border border-border bg-card" data-testid="browser-settings-disclosure">
        <summary className="cursor-pointer px-4 py-3 text-[13px] font-medium">{t("settings")}</summary>
        <div className="border-t border-border p-4">
          <BrowserSettingsSection companyId={company.id} connectionId={connection.id} provider={browserProviderOf(connection)!} />
        </div>
      </details>
    </PageContainer>
  );
}

/** Nothing to show until the company has a browser, so the page is the one button that makes one. */
function SetUpBrowser({ companyId }: { companyId: string }) {
  const t = useTranslations("browsers.page");
  const connect = useConnectConnector(companyId);
  return (
    <EmptyState
      icon={Globe}
      title={t("noBrowser")}
      description={t("noBrowserHint")}
      action={
        <Button size="sm" data-testid="set-up-browser" disabled={connect.isPending} onClick={() => connect.mutate({ identity: LOCAL_BROWSER_IDENTITY, method: LOCAL_BROWSER_METHOD, values: {} })}>
          {connect.isPending ? t("settingUp") : t("setUp")}
        </Button>
      }
    />
  );
}

/**
 * What is open, live.
 *
 * A browser runs on a task, so the live view is that task's panel pointed at the browser the person picked. The
 * newest open one is picked for them, because it is the one they just opened. A closed browser is not listed: it
 * cannot be looked at, and a list of dead sessions is not what anybody came here for.
 */
function Live({ companyId }: { companyId: string }) {
  const t = useTranslations("browsers.page");
  const browsers = useCompanyBrowsers(companyId);
  const [picked, setPicked] = useState<string | null>(null);
  const live = (browsers.data?.items ?? []).filter(isLiveBrowser);
  const current = live.find((row) => row.sessionId === picked) ?? live[0] ?? null;

  if (browsers.isPending) return <TableSkeleton rows={3} />;
  if (browsers.error) return <ErrorState error={browsers.error} onRetry={() => void browsers.refetch()} />;
  if (!current) return <EmptyState icon={Globe} title={t("noneOpen")} description={t("noneOpenHint")} />;

  return (
    <div className="flex flex-col gap-3" data-testid="live-browsers">
      {live.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          {live.map((row) => (
            <Tab key={row.sessionId} browser={row} active={row.sessionId === current.sessionId} onPick={() => setPicked(row.sessionId)} />
          ))}
        </div>
      ) : null}
      <Card className="p-[17px]">
        <TaskBrowserPanel companyId={companyId} taskId={current.taskId} browserId={current.id} />
      </Card>
    </div>
  );
}

/** One open browser, named by its saved login and by whoever is driving it. */
function Tab({ browser, active, onPick }: { browser: CompanyBrowser; active: boolean; onPick: () => void }) {
  const t = useTranslations("browsers.page");
  return (
    <Button variant={active ? "secondary" : "ghost"} size="sm" data-testid="browser-tab" aria-pressed={active} onClick={onPick}>
      {browser.identityName ?? browser.taskIdentifier} · {browser.agentName ?? t("you")}
    </Button>
  );
}

/**
 * Open one. The address is optional: a blank browser is what a person wants when they are about to sign in to
 * something, and the field is there for when they already know where they are going. The browser opens on this
 * page, so nothing navigates.
 */
function OpenBrowser({ companyId }: { companyId: string }) {
  const t = useTranslations("browsers.page");
  const open = useOpenBrowser(companyId);
  const [url, setUrl] = useState("");
  const typed = url.trim();
  const urlOk = typed === "" || /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/\S*)?$/.test(typed);

  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (!urlOk) return;
        open.mutate(typed === "" ? {} : { url: typed }, { onSuccess: () => setUrl("") });
      }}
    >
      <Label htmlFor="open-browser-url" className="sr-only">
        {t("openAt")}
      </Label>
      <Input id="open-browser-url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder={t("openAtPlaceholder")} inputMode="url" className="w-[280px]" aria-label={t("openAt")} />
      <Button type="submit" variant="gradient" size="sm" disabled={open.isPending || !urlOk}>
        <Plus />
        {open.isPending ? t("opening") : t("open")}
      </Button>
    </form>
  );
}
