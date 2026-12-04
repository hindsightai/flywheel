"use client";

import { useEffect, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { BROWSER_VIEWPORT_PRESETS, type BrowserSignIn,type BrowserViewportPreset } from "@hindsight-os/shared";
import { Badge, Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { companyHref } from "@/components/nav-items";
import { isLiveBrowser, useOpenBrowser, useBrowserControl, useBrowserNavigate, useBrowserPage, useBrowserPresence, useBrowserViewer, useBrowserViewport, useBrowserWindow, useConfirmSignIn, useTaskBrowsers } from "@/lib/api/browsers";
import { ErrorState } from "@/components/error-state";
import { LocalBrowserView } from "@/components/tasks/local-browser-view";
import { useBrowserIdentities } from "@/lib/api/browser-identities";
import { useAccessRequests } from "@/lib/api/access-requests";
import { useAgents } from "@/lib/api/agents";

const PRESENCE_MS = 60_000;
const STATUS_TONE = { starting: "neutral", running: "success", idle: "warning", stopping: "neutral", closed: "neutral", failed: "destructive" } as const;
const cents = (n: number) => `$${(n / 100).toFixed(2)}`;

/**
 * The task's Browser tab: the browser the agent is driving, live, with the person able to click, type and sign
 * in while the agent carries on. The view's URL is fetched when the tab opens and lives in this component's
 * state only. While the tab is open and the page visible, a presence ping every minute keeps an idle browser
 * from closing; "Keep open" waives the clock altogether.
 */
/**
 * `onDone` closes whatever holds the panel. Without it, Done is not shown: the Browser page has nothing to close.
 */
export function TaskBrowserPanel({ companyId, taskId, browserId, onDone, onReopen, restartSignIn, expanded = false }: {
  companyId: string;
  taskId: string;
  browserId?: string | undefined;
  onDone?: (() => void) | undefined;
  onReopen?: (session: BrowserSignIn) => void;
  restartSignIn?: () => void;
  expanded?: boolean;
}) {
  const t = useTranslations("browsers");
  const browsers = useTaskBrowsers(companyId, taskId, browserId);
  const viewer = useBrowserViewer(companyId, taskId);
  const presence = useBrowserPresence(companyId, taskId);
  const control = useBrowserControl(companyId, taskId);
  const viewport = useBrowserViewport(companyId, taskId);
  const asWindow = useBrowserWindow(companyId, taskId);
  const reopen = useOpenBrowser(companyId);
  const company = useCompany();
  const router = useRouter();
  const [preset, setPreset] = useState<BrowserViewportPreset>("fit");
  const [view, setView] = useState<{ browserId: string; url: string } | null>(null);

  const items = browsers.data?.items ?? [];
  // `browserId` is the one the caller is showing: the Browser page has several open on the one sign-in task, and
  // picking the newest would ignore the person's choice. The task's own tab names none and takes the live one.
  const asked = browserId ? (items.find((row) => row.id === browserId || row.sessionId === browserId) ?? null) : null;
  // A browser named but not in the list yet is one that was opened a moment ago: wait for it rather than fall
  // back to the newest row, which is how a person sent here to sign in ended up looking at a closed browser.
  const current = browserId ? asked : (items.find(isLiveBrowser) ?? items[0] ?? null);
  const watchable = current && isLiveBrowser(current) && current.id !== current.sessionId ? current : null;
  const watchableId = watchable?.id ?? null;

  /*
   * A closed browser in the task's tab opens again by itself, with the same saved login. On 2026-11-25 the person
   * opened the Browser tab and found a closed browser and a button to press. The Browser page has no `onDone` and
   * lists closed browsers on purpose, so it opens nothing.
   */
  const closedHere = onDone && current && !isLiveBrowser(current) && current.provider === "self_hosted" ? current : null;
  const [reopenedFrom, setReopenedFrom] = useState<string | null>(null);
  const openAgain = () => {
    if (!closedHere) return;
    setReopenedFrom(closedHere.id);
    if (restartSignIn) {
      restartSignIn();
      return;
    }
    reopen.mutate({ taskId, ...(closedHere.identityId ? { identityId: closedHere.identityId } : {}) }, {
      onSuccess: (where) => onReopen?onReopen(where):router.push(`${companyHref(company.slug, `tasks/${where.taskIdentifier}`)}?tab=browser&browser=${where.browserId}`),
    });
  };
  useEffect(() => {
    if (closedHere && reopenedFrom !== closedHere.id) openAgain();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per closed browser
  }, [closedHere?.id]);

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
  if (!current) return <p className="text-[12px] text-muted-foreground">{browserId ? t("connecting") : t("none")}</p>;

  const size = BROWSER_VIEWPORT_PRESETS.find((p) => p.id === preset);
  /**
   * Two boxes, because they answer two questions.
   *
   * `frameStyle` is the space the layout holds while no frame has arrived, and the box a hosted browser's iframe
   * fills. `imageStyle` is the live frame itself. It never sets both a width and a height, because that stretches
   * the page sideways whenever the panel is wider than the browser. On Fit the frame draws at its own size and
   * only shrinks: blowing a 1280-wide page up to fill the panel is a blurry copy of the same thing.
   */
  const frameStyle = size ? { width: `${size.width}px`, height: `${size.height}px`, maxWidth: "100%" } : expanded ? { width: "100%", height: "100%" } : { width: "100%", aspectRatio: "16 / 10" };
  const imageStyle = size ? { width: `${size.width}px`, maxWidth: "100%", height: "auto" } : expanded ? { maxWidth: "100%", maxHeight: "100cqh", width: "auto", height: "auto" } : { maxWidth: "100%", height: "auto" };
  const signingIn = current.agentId === null && current.identityId !== null;
  const hint = signingIn ? t("takeoverHintSignIn") : current.provider === "self_hosted" ? t("takeoverHintLocal") : t("takeoverHint");

  return (
    <section className={expanded ? "flex flex-1 flex-col gap-3" : "flex flex-col gap-3"} data-testid="task-browser-panel">
      {/* First, above the browser: what blocks the agent, and the one button that finishes the sign-in. */}
      {current.identityId ? (
        <SignInStatus inInbox={!!onReopen} companyId={companyId} taskId={taskId} connectionId={current.connectionId} identityId={current.identityId} browserId={watchableId} agentId={current.agentId} live={isLiveBrowser(current)} onDone={onDone} />
      ) : null}
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <Badge variant={STATUS_TONE[current.status]}>{t(`status.${current.status}`)}</Badge>
        {/* Said only when it is the whole window (D8): the page view is the default and needs no label. */}
        {watchable?.view === "full" ? <Badge variant="outline" data-testid="browser-view-full">{t("fullView")}</Badge> : null}
        {current.runStatus ? <span className="text-muted-foreground">{t(`run.${current.runStatus}`)}</span> : null}
        <span className="text-muted-foreground">{t("cost", { amount: cents(current.costCents) })}</span>
        {current.keepOpen && isLiveBrowser(current) ? <Badge variant="outline">{t("keptOpen")}</Badge> : current.idleDeadline && current.status === "idle" ? <span className="text-muted-foreground">{t("closesAt", { when: new Date(current.idleDeadline).toLocaleTimeString() })}</span> : null}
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
      {watchable ? <AddressBar companyId={companyId} taskId={taskId} browserId={watchable.id} /> : null}
      {current.progress ? <p className="text-[13px] leading-[19px]" data-testid="browser-progress">{current.progress}</p> : null}
      {current.error ? <p className="text-[13px] text-danger-text">{current.error}</p> : null}
      {watchable ? (
        view ? (
          watchable.provider === "self_hosted" ? (
            <LocalBrowserView expanded={expanded} streamUrl={view.url} style={imageStyle} placeholderStyle={frameStyle} />
          ) : (
            <div className={expanded ? "min-h-48 flex-1 overflow-auto rounded-lg border border-border/60 bg-muted/30 [contain:size]" : "overflow-auto rounded-[10px] border border-border/60 bg-muted/30"}>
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
          {/* A person's browser has no idle clock, so Keep open would change nothing. */}
          {!current.keepOpen && current.agentId !== null ? (
            <Button variant="outline" size="sm" disabled={control.isPending} onClick={() => control.mutate({ browserId: current.id, action: "keep_open" })}>
              {t("keepOpen")}
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" disabled={control.isPending} onClick={() => control.mutate({ browserId: current.id, action: "end" })}>
            {t("closeBrowser")}
          </Button>
          {current.provider === "self_hosted" && watchable ? (
            <>
              {/* The browser itself, in a tab: a page this server serves, with the person's own mouse and keys
                  going straight to it. Offered only where the browser has a window to open, which is a browser in
                  the full image. On a page view the button only answered with an error. */}
              {watchable.view === "full" ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={asWindow.isPending}
                  onClick={() => asWindow.mutate(watchable.id, { onSuccess: (where) => window.open(where.url, "_blank", "noopener") })}
                >
                  <ExternalLink />
                  {t("openWindow")}
                </Button>
              ) : null}
            </>
          ) : null}
          <span className="text-[12px] text-muted-foreground">{hint}</span>
        </div>
      ) : null}
      {/* A closed browser is not a dead end: a new one opens with every cookie the organization's browsers saved. */}
      {!isLiveBrowser(current) && current.provider === "self_hosted" ? (
        <div className="flex flex-wrap items-center gap-2 rounded-[10px] border border-dashed border-border/60 p-4" data-testid="browser-closed">
          <p className="min-w-0 flex-1 text-[13px] text-muted-foreground">{closedHere && !reopen.isError ? t("reopening") : t("closedHint")}</p>
          {/* The button is there when the browser could not open by itself, and on the Browser page. */}
          {!closedHere || reopen.isError ? (
            <Button
              size="sm"
              variant="gradient"
              disabled={reopen.isPending}
              onClick={() =>
                closedHere
                  ? openAgain()
                  : reopen.mutate({ taskId, ...(current.identityId ? { identityId: current.identityId } : {}) }, {
                      onSuccess: (where) => router.push(`${companyHref(company.slug, `tasks/${where.taskIdentifier}`)}?tab=browser&browser=${where.browserId}`),
                    })
              }
            >
              {reopen.isPending ? t("reopening") : t("reopen")}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/**
 * What blocks the agent, and the one button that finishes the sign-in.
 *
 * On 2026-11-18 a person signed in to Google and the browser said nothing. They could not tell whether they were
 * done, and the Save button sat among four others.
 *
 * On 2026-11-24 this line said "You are signed in to YouTube Channel. You are done." over a blank page, and
 * youtube.com showed a Sign in button. Then the person could not tell what to do: Save login sat at the bottom,
 * off the screen, and it did not close the browser. Now the line names the site and the agent it blocks, and
 * "I have signed in" is the one action. The server takes the word of the person, answers the ask and the question
 * of the task, and this panel closes. The browser stays open for the agents. The line never says done by itself,
 * because a stored mark can be stale.
 *
 * An agent's browser shows the line only while its login needs a sign-in. The agent drives that browser, so the
 * button leaves it open.
 */
function SignInStatus({ companyId, taskId, connectionId, identityId, browserId, agentId, live, onDone,inInbox }: {inInbox:boolean; companyId: string; taskId: string; connectionId: string; identityId: string; browserId: string | null; agentId: string | null; live: boolean; onDone?: (() => void) | undefined }) {
  const t = useTranslations("browsers.signInStatus");
  const identities = useBrowserIdentities(companyId, connectionId, true, 5000, taskId);
  const asks = useAccessRequests(companyId);
  const agents = useAgents(companyId);
  const confirm = useConfirmSignIn(companyId, taskId);
  // True once the person pressed "I have signed in" and the server took it.
  const [saidSignedIn, setSaidSignedIn] = useState(false);
  const login = identities.data?.items.find((row) => row.id === identityId) ?? null;
  if (agentId !== null && login?.status !== "needs_sign_in") return null;
  const account = login?.name ?? t("theAccount");

  if (!live) {
    return (
      <div data-testid="sign-in-status" data-done={saidSignedIn ? "true" : "false"} className={saidSignedIn ? "rounded-[10px] border border-success/40 bg-success/10 px-3 py-2" : "rounded-[10px] border border-border/60 bg-muted/30 px-3 py-2"}>
        <p className="text-[13px] text-foreground">{saidSignedIn ? t("doneClosed", { account }) : t("closedNotDone", { account })}</p>
      </div>
    );
  }

  // The agent the sign-in blocks: the one driving this browser, or the one whose ask names this login's site.
  const sites = new Set((login?.origins ?? []).map(hostOf));
  const ask = asks.data?.items.find((row) => row.status === "pending" && row.origins.some((origin) => sites.has(hostOf(origin))));
  const blockedId = agentId ?? (ask?.requestedBy?.kind === "agent" ? ask.requestedBy.id : null);
  const requester=agents.data?.find(row=>row.id===blockedId);
  const agentName=inInbox?requester?.title:requester?.name;

  // A sign-in that held. The browser stays open for the agents, so the line says done here and the panel closes.
  if (saidSignedIn) {
    return (
      <div data-testid="sign-in-status" data-done="true" className="rounded-[10px] border border-success/40 bg-success/10 px-3 py-2">
        <p className="text-[13px] text-foreground">{t("doneOpen", { account })}</p>
      </div>
    );
  }

  return (
    <div data-testid="sign-in-status" data-done="false" className="flex flex-wrap items-center gap-3 rounded-[10px] border border-warning/40 bg-warning/10 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium text-foreground">{agentName ? t("blocker", { account, agent: agentName }) : t("blockerNoAgent", { account })}</p>
        <p className="text-[13px] text-foreground" data-testid="sign-in-answer">
          {t("thenPress")}
        </p>
      </div>
      <Button
        size="sm"
        disabled={browserId === null || confirm.isPending}
        onClick={() => {
          if (!browserId) return;
          confirm.mutate(browserId, {
            onSuccess: () => {
              setSaidSignedIn(true);
              // On 2026-11-25 the browser stayed open after a sign-in, and the panel did nothing the person could see.
              onDone?.();
            },
          });
        }}
      >
        {confirm.isPending ? t("checking") : t("confirm")}
      </Button>
    </div>
  );
}

/** `https://studio.youtube.com/x` is `studio.youtube.com`. Text that is not a URL is itself. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/**
 * The address bar.
 *
 * A browser without one is a dead end: a person who opens a blank browser has nowhere to go, and a person
 * watching an agent cannot see where it is. The field shows where the browser is until the person types, and
 * then it is theirs until they send it. The address is re-read every few seconds, because clicking a link in
 * the view changes it.
 */
function AddressBar({ companyId, taskId, browserId }: { companyId: string; taskId: string; browserId: string }) {
  const t = useTranslations("browsers");
  const page = useBrowserPage(companyId, taskId, browserId);
  const navigate = useBrowserNavigate(companyId, taskId);
  const [typed, setTyped] = useState<string | null>(null);
  const here = page.data?.url && page.data.url !== "about:blank" ? page.data.url : "";
  const value = typed ?? here;

  return (
    <form
      className="flex items-center gap-2"
      data-testid="browser-address-bar"
      onSubmit={(event) => {
        event.preventDefault();
        const url = withScheme(value.trim());
        if (!url) return;
        navigate.mutate({ browserId, url }, { onSuccess: (answer) => setTyped(answer.url === "about:blank" ? "" : answer.url) });
      }}
    >
      <Input value={value} onChange={(event) => setTyped(event.target.value)} placeholder={t("addressPlaceholder")} aria-label={t("address")} inputMode="url" className="h-8 flex-1" />
      <Button type="submit" size="sm" variant="outline" disabled={navigate.isPending || withScheme(value.trim()) === null}>
        {t("go")}
      </Button>
    </form>
  );
}

/** `youtube.com` is what a person types; the server takes a full address. Null for anything that is not one. */
function withScheme(input: string): string | null {
  if (input === "") return null;
  const url = /^https?:\/\//i.test(input) ? input : `https://${input}`;
  return /^https?:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/.test(url) ? url : null;
}
