"use client";

import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { BROWSER_VIEWPORT_PRESETS, type BrowserViewportPreset, type TaskBrowser } from "@hindsight-os/shared";
import { Badge, Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { isLiveBrowser, useBrowserControl, useBrowserPresence, useBrowserViewer, useBrowserViewport, useTaskBrowsers } from "@/lib/api/browsers";
import { ErrorState } from "@/components/error-state";
import { LocalBrowserView } from "@/components/tasks/local-browser-view";
import { SaveLoginDialog } from "@/components/tasks/save-login-dialog";

const PRESENCE_MS = 60_000;
const STATUS_TONE = { starting: "neutral", running: "success", idle: "warning", stopping: "neutral", closed: "neutral", failed: "destructive" } as const;
const cents = (n: number) => `$${(n / 100).toFixed(2)}`;

/**
 * The task's Browser tab: the browser the agent is driving, live, with the person able to click, type and sign
 * in while the agent carries on. The view's URL is fetched when the tab opens and lives in this component's
 * state only. While the tab is open and the page visible, a presence ping every minute keeps an idle browser
 * from closing; "Keep open" waives the clock altogether.
 */
export function TaskBrowserPanel({ companyId, taskId }: { companyId: string; taskId: string }) {
  const t = useTranslations("browsers");
  const browsers = useTaskBrowsers(companyId, taskId);
  const viewer = useBrowserViewer(companyId, taskId);
  const presence = useBrowserPresence(companyId, taskId);
  const control = useBrowserControl(companyId, taskId);
  const viewport = useBrowserViewport(companyId, taskId);
  const [preset, setPreset] = useState<BrowserViewportPreset>("fit");
  const [view, setView] = useState<{ browserId: string; url: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const items = browsers.data?.items ?? [];
  const current = items.find(isLiveBrowser) ?? items[0] ?? null;
  const watchable = current && isLiveBrowser(current) && current.id !== current.sessionId ? current : null;
  const watchableId = watchable?.id ?? null;

  // The view is asked for once per browser; a closed one drops it, and the sweep's answer is what the footer shows.
  useEffect(() => {
    if (!watchableId) {
      setView(null);
      return;
    }
    if (view?.browserId === watchableId) return;
    viewer.mutate({ browserId: watchableId, viewport: preset }, { onSuccess: (answer) => setView({ browserId: watchableId, url: answer.url }), onError: () => setView(null) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-asked only when the browser changes
  }, [watchableId]);

  useEffect(() => {
    if (!watchableId) return;
    const ping = () => {
      if (document.visibilityState === "visible") presence.mutate(watchableId);
    };
    ping();
    const timer = setInterval(ping, PRESENCE_MS);
    document.addEventListener("visibilitychange", ping);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ping);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one heartbeat per open browser
  }, [watchableId]);

  if (browsers.isPending) return <p className="text-[12px] text-muted-foreground">{t("loading")}</p>;
  if (browsers.error) return <ErrorState error={browsers.error} onRetry={() => void browsers.refetch()} />;
  if (!current) return <p className="text-[12px] text-muted-foreground">{t("none")}</p>;

  const size = BROWSER_VIEWPORT_PRESETS.find((p) => p.id === preset);
  const frameStyle = size ? { width: `${size.width}px`, height: `${size.height}px`, maxWidth: "100%" } : { width: "100%", aspectRatio: "16 / 10" };
  const hint = current.provider === "self_hosted" ? t("takeoverHintLocal") : t("takeoverHint");

  return (
    <section className="flex flex-col gap-3" data-testid="task-browser-panel">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <Badge variant={STATUS_TONE[current.status]}>{t(`status.${current.status}`)}</Badge>
        {/* Said only when it is the whole window (D8): the page view is the default and needs no label. */}
        {watchable?.view === "full" ? <Badge variant="outline" data-testid="browser-view-full">{t("fullView")}</Badge> : null}
        {current.runStatus ? <span className="text-muted-foreground">{t(`run.${current.runStatus}`)}</span> : null}
        <span className="text-muted-foreground">{t("cost", { amount: cents(current.costCents) })}</span>
        {current.keepOpen ? <Badge variant="outline">{t("keptOpen")}</Badge> : current.idleDeadline && current.status === "idle" ? <span className="text-muted-foreground">{t("closesAt", { when: new Date(current.idleDeadline).toLocaleTimeString() })}</span> : null}
        <div className="flex-1" />
        {watchable ? (
          <Select value={preset} onValueChange={(next) => { const p = next as BrowserViewportPreset; setPreset(p); viewport.mutate({ browserId: watchable.id, preset: p }); }}>
            <SelectTrigger aria-label={t("viewport")} className="h-8 w-[140px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="fit">{t("viewportFit")}</SelectItem>
              {BROWSER_VIEWPORT_PRESETS.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {t(`viewportPreset.${p.id}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>
      {current.progress ? <p className="text-[13px] leading-[19px]" data-testid="browser-progress">{current.progress}</p> : null}
      {current.error ? <p className="text-[13px] text-danger">{current.error}</p> : null}
      {watchable ? (
        view ? (
          watchable.provider === "self_hosted" ? (
            <LocalBrowserView companyId={companyId} taskId={taskId} browserId={watchable.id} streamUrl={view.url} style={frameStyle} />
          ) : (
            <div className="overflow-auto rounded-[10px] border border-border/60 bg-muted/30">
              <iframe title={t("viewTitle")} src={view.url} style={frameStyle} className="block bg-background" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" allow="clipboard-read; clipboard-write" />
            </div>
          )
        ) : (
          <div className="flex flex-col items-start gap-2 rounded-[10px] border border-dashed border-border/60 p-4 text-[13px] text-muted-foreground">
            <span>{viewer.isPending ? t("connecting") : t("viewUnavailable")}</span>
            {!viewer.isPending ? (
              <Button variant="outline" size="sm" onClick={() => viewer.mutate({ browserId: watchable.id, viewport: preset }, { onSuccess: (answer) => setView({ browserId: watchable.id, url: answer.url }) })}>
                <RefreshCw />
                {t("reconnect")}
              </Button>
            ) : null}
          </div>
        )
      ) : current.result ? (
        <div className="rounded-[10px] border border-border/60 p-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground">{t("result")}</h3>
          <p className="whitespace-pre-wrap text-[13px] leading-[19px]">{current.result}</p>
        </div>
      ) : null}
      {isLiveBrowser(current) ? (
        <div className="flex flex-wrap items-center gap-2">
          {current.provider === "browser_use_cloud" && (current.runStatus === "running" || current.runStatus === "queued" || current.runStatus === "creating") ? (
            <Button variant="outline" size="sm" disabled={control.isPending} onClick={() => control.mutate({ browserId: current.id, action: "cancel" })}>
              {t("cancelRun")}
            </Button>
          ) : null}
          {!current.keepOpen ? (
            <Button variant="outline" size="sm" disabled={control.isPending} onClick={() => control.mutate({ browserId: current.id, action: "keep_open" })}>
              {t("keepOpen")}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" disabled={control.isPending} onClick={() => control.mutate({ browserId: current.id, action: "end" })}>
            {t("closeBrowser")}
          </Button>
          {current.provider === "self_hosted" && watchable ? (
            <>
              <Button variant="outline" size="sm" onClick={() => setSaving(true)}>
                {t("saveLoginButton")}
              </Button>
              <SaveLoginDialog open={saving} onOpenChange={setSaving} companyId={companyId} taskId={taskId} browserId={watchable.id} connectionId={current.connectionId} identityId={current.identityId} />
            </>
          ) : null}
          <span className="text-[12px] text-muted-foreground">{hint}</span>
        </div>
      ) : null}
      {items.length > 1 ? (
        <ul className="flex flex-col gap-1 text-[12px] text-muted-foreground" data-testid="browser-history">
          {items.filter((b) => b !== current).map((b: TaskBrowser) => (
            <li key={b.sessionId}>
              {t(`status.${b.status}`)} · {new Date(b.createdAt).toLocaleString()} · {t("cost", { amount: cents(b.costCents) })}
              {b.result ? ` · ${b.result.slice(0, 120)}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
