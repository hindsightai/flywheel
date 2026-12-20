"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ArrowRight, CheckCircle2, Globe, Plug } from "lucide-react";
import type { BrowserSignIn,ConnectTaskView, ConnectWay, PendingConnect, TaskDetail, ToolWays } from "@hindsightai/shared";
import { Button, Label, RadioGroup, RadioGroupItem, SectionLabel } from "@hindsightai/ui";
import { useAggregators } from "@/lib/api/aggregators";
import { useConnectTask, useFinishPendingConnect, usePickConnectTool, useRaiseConnectSignIn, useSetConnectTaskConnection } from "@/lib/api/connector-ways";
import { useConnectConnector, useConnectorStatus } from "@/lib/api/connectors";
import { useErrorToast } from "@/lib/api/errors";
import { useAccessRequests, useSignInForAccessRequest } from "@/lib/api/access-requests";
import { useAcceptInteraction, useRejectInteraction, useTaskInteractions } from "@/lib/api/interactions";
import { useRouter } from "@/i18n/navigation";
import { queryKeys } from "@/lib/api/keys";
import { ConnectDialog } from "@/components/connectors/aggregator-accounts";
import { ConnectionScope } from "@/components/connectors/connection-scope";
import { ConnectorLogo } from "@/components/connectors/connector-logo";
import { useConnectWay } from "@/components/connectors/use-connect-way";
import { WayBody, wayTestId } from "@/components/connectors/ways-list";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";

/** The key of one way in the way picker. */
const wayKey = (way: ConnectWay, at: number) => `${wayTestId(way)}-${at}`;

/**
 * A connect task: the tools of the slot's kind, and the ways to connect the one the person picks.
 *
 * The suggested tool is picked until the person picks another. A pick is stored on the task. The person then picks
 * a way. The server puts the best way first, so the first way is picked until the person picks another. One button
 * at the foot starts the picked way. A connector way closes the task when the server reads the tool as connected.
 * Only the browser way has "I connected it": the server cannot read a browser sign-in, so the person says so.
 *
 * The browser way signs in on the organization's browser, so the agents can use the saved login. Setup raises a
 * sign-in request that names the task. "Sign in" starts that request's sign-in and opens the Browser tab. A task
 * with no pending sign-in request, such as a closed task, raises a new one first.
 *
 * A connected tool shows each connection, and each active Composio account by its name. With more than one, the
 * person says which one the team uses. The panel then offers the other ways, and one more Composio account. The
 * new account takes the team's name, and the panel saves it as the team's account when its sign-in is done.
 *
 * An aggregator the organization does not hold is set up here, in its own dialog. The dialog then connects the tool.
 * When the tool needs its own sign-in, the panel shows one button that opens it in a new tab, and reads the task
 * until the tool is connected.
 *
 * Part 1: an optional connect task holds nothing. Its foot has "Not now", which declines the setup request. The
 * task closes, and the team does not ask for the same kind of tool for 30 days.
 */
export function ConnectPanel({ companyId, slug, task, onBrowser, resume, hideSkip = false }: {
  onBrowser?: (session: BrowserSignIn, url: string) => void;
  resume?: { url: string; open: () => void } | undefined;
  hideSkip?: boolean;
  companyId: string; slug: string; task: TaskDetail;
}) {
  const t = useTranslations("task.connect");
  const ways = useTranslations("connectors.ways");
  const accounts = useTranslations("connectors.accounts");
  // The connect that waits on an aggregator setup. While it is set, the setup dialog is open on this page.
  const [setup, setSetup] = useState<PendingConnect | null>(null);
  // The aggregator is set up and the tool needs its own sign-in. The person opens it with one click.
  const [toolSignIn, setToolSignIn] = useState<{ url: string; provider: PendingConnect["provider"] } | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const aggregators = useAggregators(companyId, { poll: signingIn });
  const finish = useFinishPendingConnect(companyId);
  const connectWay = useConnectWay(companyId, slug, `/c/${slug}/tasks/${task.identifier}`, { onSetUp: setSetup });
  // While the person signs in on the aggregator's page, the panel reads the task every 3 seconds.
  const view = useConnectTask(companyId, task.id, connectWay.awaiting !== null);
  const pick = usePickConnectTool(companyId, task.id);
  const client = useQueryClient();
  const interactions = useTaskInteractions(companyId, task.id);
  const accept = useAcceptInteraction(companyId);
  // Part 1: "Not now" declines the setup request of an optional task. The answer invalidates the whole organization,
  // so the task reads again and its row leaves "Ways to do better".
  const decline = useRejectInteraction(companyId);
  const [declined, setDeclined] = useState(false);
  const accessRequests = useAccessRequests(companyId);
  const signIn = useSignInForAccessRequest(companyId);
  const raiseSignIn = useRaiseConnectSignIn(companyId, task.id);
  const router = useRouter();
  // The pick shows at once. The server stores it in the background.
  const [chosen, setChosen] = useState<string | null>(null);
  const [chosenWay, setChosenWay] = useState<string | null>(null);
  // The server lists the picked tool first. The tiles keep the order of the first load, so a tile does not move
  // under the cursor after a pick.
  const order = useRef<string[]>([]);

  // The tool it waited on is connected: stop reading.
  const awaitedConnected = connectWay.awaiting !== null && (view.data?.tools.tools.some((tool) => tool.identity === connectWay.awaiting && tool.connected) ?? false);
  const { stopAwaiting } = connectWay;
  useEffect(() => {
    if (awaitedConnected) stopAwaiting();
  }, [awaitedConnected, stopAwaiting]);
  // A connected tool closes an open task on the server and settles its request. The page reads again what that
  // changed, so it does not ask the person for a tool that is connected.
  const closed = task.status === "done" || task.status === "cancelled";
  const closedOnServer = !closed && (view.data?.tools.tools.some((tool) => tool.connected) ?? false);
  useEffect(() => {
    if (!closedOnServer) return;
    void client.invalidateQueries({ queryKey: queryKeys.task(companyId, task.id), exact: true });
    void client.invalidateQueries({ queryKey: queryKeys.taskByIdentifier(companyId, task.identifier), exact: true });
    void client.invalidateQueries({ queryKey: queryKeys.interactions(companyId, task.id), exact: true });
    void client.invalidateQueries({ queryKey: queryKeys.waiting(companyId), exact: true });
    void client.invalidateQueries({ queryKey: queryKeys.improvements(companyId), exact: true });
  }, [closedOnServer, client, companyId, task.id, task.identifier]);

  if (view.isPending) return <CardSkeleton className="h-40" />;
  if (view.error) return <ErrorState error={view.error} onRetry={() => void view.refetch()} />;
  if (!view.data) return null;
  for (const tool of view.data.tools.tools) if (!order.current.includes(tool.identity)) order.current.push(tool.identity);
  const allTools = [...view.data.tools.tools].sort((a, b) => order.current.indexOf(a.identity) - order.current.indexOf(b.identity));
  // A closed task that a tool answered shows that tool. There is nothing left to pick.
  const answered = closed && allTools.some((tool) => tool.connected);
  const tools = answered ? allTools.filter((tool) => tool.connected) : allTools;
  const pickedIdentity = chosen ?? view.data.picked ?? view.data.suggested;
  const picked = tools.find((tool) => tool.identity === pickedIdentity)
    ?? (answered || tools.length === 1 ? tools[0] : null) ?? null;
  const toolWays = picked?.ways ?? [];
  const wayAt = Math.max(0, toolWays.findIndex((way, at) => wayKey(way, at) === chosenWay));
  const way = toolWays[wayAt] ?? null;
  // The setup request of a connect task. Its accept is "I connected it".
  const setupRequest = (interactions.data ?? []).find((interaction) => interaction.status === "pending" && interaction.kind === "confirmation") ?? null;
  // The sign-in request that setup raised for this task.
  const signInRequest = (accessRequests.data?.items ?? []).find((request) => request.status === "pending" && request.taskId === task.id) ?? null;
  const busy = connectWay.busy || signIn.isPending || raiseSignIn.isPending || decline.isPending || finish.isPending;
  const showsConnect = picked !== null && !picked.connected && way !== null && way.kind !== "connected" && toolSignIn === null;
  const setupAccount = setup ? (aggregators.data ?? []).find((account) => account.provider === setup.provider) ?? null : null;
  // The aggregator took the key. Connect the tool through it now.
  const finishSetup = (pending: PendingConnect) =>
    finish.mutate(pending.id, {
      onSuccess: (result) => {
        if (result.authorizationUrl) setToolSignIn({ url: result.authorizationUrl, provider: pending.provider });
        else void view.refetch();
      },
    });
  // Only an optional task with its request still open can be declined here.
  const showsNotNow = !hideSkip && !closed && view.data.optional && setupRequest !== null && !declined;
  // The connection the picked tool is connected on. A browser sign-in holds no scope of its own here.
  const connectedOn = toolWays.flatMap((option) => (option.kind === "connected" && option.through !== "browser" && option.connectionId ? [option.connectionId] : []))[0] ?? null;

  const choose = (identity: string) => {
    setChosen(identity);
    setChosenWay(null);
    pick.mutate(identity);
  };

  // The browser way: the organization's browser opens at the sign-in page. The person signs in there, then says
  // so with "I connected it". With no pending sign-in request, the server raises one for the task first.
  const startBrowser = (tool: ToolWays, url: string) => {
    if (resume?.url === url) return resume.open();
    const start = (id: string) => signIn.mutate({ id, url, expectedAttemptId: signInRequest?.expectedAttemptId }, { onSuccess: (where) => onBrowser ? onBrowser(where, url) : router.push(`/c/${slug}/tasks/${where.taskIdentifier}?tab=browser&browser=${where.browserId}`) });
    if (signInRequest) start(signInRequest.id);
    else raiseSignIn.mutate(tool.identity, { onSuccess: (request) => start(request.id) });
  };

  const onConnect = () => {
    if (!picked || !way) return;
    if (way.kind === "browser") startBrowser(picked, way.signInUrl);
    else connectWay.run(picked, way);
  };

  const manualConfirmation = way?.kind === "browser" && setupRequest && showsConnect ? (
    <Button variant="outline" disabled={accept.isPending} onClick={() => accept.mutate({ interactionId: setupRequest.id, body: {} })}>
      {t("connectedIt")}
    </Button>
  ) : null;
  let connectLabel = picked ? t("connectTool", { tool: picked.name }) : "";
  if (picked && way?.kind === "browser") {
    connectLabel = onBrowser ? t("signInToTool", { tool: picked.name }) : ways("signInButton");
    if (resume?.url === way.signInUrl) connectLabel = t("resumeBrowser");
  }
  const connectButton = showsConnect && (
    <Button className="justify-self-start" disabled={busy} onClick={onConnect}>
      {connectLabel}<ArrowRight className="size-4" aria-hidden />
    </Button>
  );
  const choices = (
    <div className="grid gap-4">
        <RadioGroup value={picked?.identity ?? ""} onValueChange={choose} aria-label={t(answered ? "connectedHeading" : "heading")} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {tools.map((tool) => (
            <div
              key={tool.identity}
              className="relative flex min-h-[88px] flex-col justify-between gap-3 rounded-[10px] border border-border/60 bg-card p-3 transition-colors hover:border-border has-[[data-state=checked]]:border-foreground has-[[data-state=checked]]:ring-1 has-[[data-state=checked]]:ring-foreground"
            >
              <ConnectorLogo slug={tool.identity} name={tool.name} logo={tool.logo} size={28} />
              <RadioGroupItem id={`connect-tool-${tool.identity}`} value={tool.identity} className="absolute right-3 top-3" />
              {/* The label covers the tile, so a click anywhere on it picks the tool. */}
              <div className="flex flex-col gap-0.5">
                <Label htmlFor={`connect-tool-${tool.identity}`} className="text-[13px] font-medium text-foreground after:absolute after:inset-0 after:cursor-pointer">
                  {tool.name}
                </Label>
                {tool.connected ? <span className="text-[12px] font-medium text-success-text">{t("connectedBadge")}</span> : null}
              </div>
            </div>
          ))}
        </RadioGroup>
        {picked?.connected ? (
          <ConnectedWays
            companyId={companyId}
            view={view.data}
            tool={picked}
            busy={busy}
            onWay={(option) => connectWay.run(picked, option)}
            onBrowser={(url) => startBrowser(picked, url)}
            scope={connectedOn ? <ConnectionScope companyId={companyId} connectionId={connectedOn} identity={picked.identity} /> : null}
          />
        ) : picked ? (
          <div className="flex flex-col gap-2">
            <SectionLabel as="h3">{t("waysHeading", { tool: picked.name })}</SectionLabel>
            <RadioGroup value={way ? wayKey(way, wayAt) : ""} onValueChange={setChosenWay} aria-label={t("waysHeading", { tool: picked.name })} className="gap-2">
              {toolWays.map((option, at) => (
                <div
                  key={wayKey(option, at)}
                  data-testid={wayTestId(option)}
                  className="relative flex items-center gap-3 rounded-[10px] border border-border/60 bg-card px-3 py-2.5 transition-colors hover:border-border has-[[data-state=checked]]:border-primary/60 has-[[data-state=checked]]:bg-primary/[0.03]"
                >
                  {option.kind === "aggregator" ? null : (
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-[6px] bg-muted text-muted-foreground">
                      {option.kind === "browser" ? <Globe className="size-3.5" aria-hidden /> : <Plug className="size-3.5" aria-hidden />}
                    </span>
                  )}
                  <Label htmlFor={`connect-way-${at}`} className="min-w-0 flex-1 cursor-pointer font-normal leading-[18px] after:absolute after:inset-0">
                    <WayBody way={option} t={ways} />
                  </Label>
                  {at === 0 && option.kind !== "connected" ? (
                    <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{t("best")}</span>
                  ) : null}
                  <RadioGroupItem id={`connect-way-${at}`} value={wayKey(option, at)} className="relative" />
                </div>
              ))}
            </RadioGroup>
          </div>
        ) : null}
      {onBrowser && manualConfirmation && <div>{manualConfirmation}</div>}
    </div>
  );
  return (
    <section aria-label={t("heading")} data-testid="connect-panel" className={onBrowser ? "grid gap-3" : "overflow-hidden rounded-[12px] border border-border/60 bg-card"}>
      {onBrowser && connectButton}
      {onBrowser && !picked?.connected && picked ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium text-muted-foreground">{t("connectionOptions")}</summary>
          <div className="pt-3">{choices}</div>
        </details>
      ) : (
        <div className="flex flex-col gap-5 p-5">
          <div>
            <SectionLabel className="[&_h2]:text-primary">{t(answered ? "connectedHeading" : "heading")}</SectionLabel>
            <p className="mt-2 text-[18px] font-semibold tracking-[-0.01em] text-foreground">{view.data.tools.label}</p>
            <p className="mt-1 text-[13px] leading-[19px] text-muted-foreground">{view.data.purpose}</p>
          </div>
          {choices}
        </div>
      )}
      {picked && toolSignIn ? (
        <div data-testid="connect-tool-sign-in" className="flex flex-wrap items-center gap-3 border-t border-border/60 bg-muted/40 px-5 py-3">
          <p role="status" className="min-w-0 flex-1 text-[13px] text-foreground">
            {connectWay.awaiting === picked.identity
              ? t("waitingForTool", { tool: picked.name })
              : t("signInStep", { provider: accounts(`provider.${toolSignIn.provider}`), tool: picked.name })}
          </p>
          <Button
            onClick={() => {
              // Opened in the click's own handler, so the browser does not block the new tab.
              window.open(toolSignIn.url, "_blank", "noopener,noreferrer");
              connectWay.awaitTool(picked.identity);
            }}
          >
            {t("signInTool", { tool: picked.name })}
            <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      ) : null}
      {setup && setupAccount ? (
        <ConnectDialog
          companyId={companyId}
          provider={setupAccount.provider}
          name={accounts(`provider.${setupAccount.provider}`)}
          currentUrl={setupAccount.url}
          currentUserId={setupAccount.userId}
          supportsOAuth={setupAccount.supportsOAuth}
          status={setupAccount.status}
          pending={setup}
          onKeySaved={() => finishSetup(setup)}
          onSigningInChange={(next) => {
            setSigningIn(next);
            // The aggregator sign-in carries the pending connect, so its callback goes on to the tool's sign-in.
            if (next) connectWay.awaitTool(setup.identity);
          }}
          onOpenChange={(open) => {
            if (!open) setSetup(null);
          }}
        />
      ) : null}
      {declined ? (
        <div className="border-t border-border/60 bg-muted/40 px-5 py-3">
          <p role="status" className="text-[13px] text-muted-foreground">
            {t("notAgain")}
          </p>
        </div>
      ) : null}
      {!declined && ((!onBrowser && showsConnect) || showsNotNow) ? (
        <div className={onBrowser ? "flex flex-wrap items-center gap-2" : "flex flex-wrap items-center gap-3 border-t border-border/60 bg-muted/40 px-5 py-3"}>
          {showsNotNow && setupRequest ? (
            <Button variant="ghost" disabled={busy} onClick={() => decline.mutate({ interactionId: setupRequest.id, body: { reason: "" } }, { onSuccess: () => setDeclined(true) })}>
              {t("notNow")}
            </Button>
          ) : null}
          {!onBrowser && showsConnect && (
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {manualConfirmation}
              {connectButton}
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** The key of the "Another Composio account" option among the other ways. */
const ANOTHER_ACCOUNT = "another-account";

/** One connection the team can use: a Composio account, or Arcade or the browser login. */
interface Choice {
  key: string;
  through: "composio" | "arcade" | "browser";
  account: string | null;
  label: string;
}

/**
 * A connected tool: each connection, the one the team uses, and the other ways to connect it.
 *
 * The Composio accounts come from Composio on each read. Only an active account can be the team's account. After
 * the person starts another account, the panel reads Composio every 2.5 seconds. The first active account that
 * has the team's name, or that was not there before, becomes the team's account.
 */
function ConnectedWays({
  companyId,
  view,
  tool,
  busy,
  onWay,
  onBrowser,
  scope,
}: {
  companyId: string;
  view: ConnectTaskView;
  tool: ToolWays;
  busy: boolean;
  onWay: (way: ConnectWay) => void;
  onBrowser: (url: string) => void;
  scope: React.ReactNode;
}) {
  const t = useTranslations("task.connect");
  const ways = useTranslations("connectors.ways");
  const toastError = useErrorToast();
  const through = new Set(tool.ways.flatMap((option) => (option.kind === "connected" ? [option.through] : [])));
  // The account the panel waits for: its name, and the accounts Composio held before.
  const [awaiting, setAwaiting] = useState<{ alias: string | null; known: string[] } | null>(null);
  const status = useConnectorStatus(companyId, tool.identity, through.has("composio") ? "composio" : null, awaiting !== null, { read: true });
  const connect = useConnectConnector(companyId);
  const save = useSetConnectTaskConnection(companyId, view.taskId);
  const [chosenOther, setChosenOther] = useState<string | null>(null);
  const active = (status.data?.accounts ?? []).filter((account) => account.status === "ACTIVE");
  // Composio takes 100 characters for a name.
  const alias = view.teamName ? view.teamName.slice(0, 100) : null;

  const added = awaiting ? active.find((account) => (awaiting.alias !== null && account.alias === awaiting.alias) || !awaiting.known.includes(account.id)) : undefined;
  const addedAccount = added ? (added.alias ?? added.id) : null;
  const { mutate: saveConnection } = save;
  useEffect(() => {
    if (!addedAccount) return;
    setAwaiting(null);
    saveConnection({ identity: tool.identity, through: "composio", account: addedAccount });
  }, [addedAccount, saveConnection, tool.identity]);

  const choices: Choice[] = tool.ways.flatMap((option): Choice[] => {
    if (option.kind !== "connected") return [];
    if (option.through === "composio") {
      if (active.length === 0) return [{ key: "composio", through: "composio", account: null, label: ways("connected", { through: "composio" }) }];
      return active.map((account) => ({ key: `composio:${account.id}`, through: "composio", account: account.alias ?? account.id, label: t("composioAccount", { name: account.alias ?? account.id }) }));
    }
    if (option.through === "arcade" || option.through === "browser") return [{ key: option.through, through: option.through, account: null, label: ways("connected", { through: option.through }) }];
    return [];
  });
  const saved = view.connection?.identity === tool.identity ? view.connection : null;
  const savedChoice = saved ? choices.find((choice) => choice.through === saved.through && choice.account === saved.account) ?? null : null;

  // The other ways. A browser login that is saved is not offered again.
  const others = [
    ...(through.has("composio") ? [{ key: ANOTHER_ACCOUNT, way: null }] : []),
    ...tool.ways.flatMap((option, at) => (option.kind === "connected" || (option.kind === "browser" && through.has("browser")) ? [] : [{ key: wayKey(option, at), way: option }])),
  ];
  const other = others.find((option) => option.key === chosenOther) ?? others[0] ?? null;

  const start = () => {
    if (!other) return;
    if (other.way === null) {
      connect.mutate(
        { identity: tool.identity, provider: "composio", another: true, ...(alias ? { alias } : {}) },
        {
          onSuccess: (result) => {
            if (!result.authorizationUrl) return;
            window.open(result.authorizationUrl, "_blank", "noopener,noreferrer");
            setAwaiting({ alias, known: (status.data?.accounts ?? []).map((account) => account.id) });
          },
          onError: (err) => toastError(err),
        },
      );
    } else if (other.way.kind === "browser") onBrowser(other.way.signInUrl);
    else onWay(other.way);
  };
  const startLabel = !other ? null : other.way === null ? t("addAccount") : other.way.kind === "browser" ? ways("signInButton") : t("connectTool", { tool: tool.name });

  return (
    <>
      {/* The server reads the tool as connected. The panel lists each connection, and each active Composio account. */}
      <div data-testid="connect-connected" className="flex items-center gap-3 rounded-[10px] border border-success/30 bg-success/5 px-3 py-2.5">
        <CheckCircle2 className="size-5 shrink-0 text-success-text" aria-hidden />
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-foreground">{t("isConnected", { tool: tool.name })}</p>
          {tool.ways.map((option, at) =>
            option.kind === "connected" ? (
              <div key={at}>
                <p className="text-[12px] text-muted-foreground">{ways("connected", { through: option.through })}</p>
                {option.through === "composio" && active.length > 0 ? (
                  <ul className="text-[12px] text-muted-foreground">
                    {active.map((account) => (
                      <li key={account.id}>{t("account", { name: account.alias ?? account.id })}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null,
          )}
        </div>
      </div>
      {/* Who can use the tool: every agent, until the person picks teams. */}
      {scope}
      {choices.length > 1 ? (
        <div className="flex flex-col gap-2">
          <SectionLabel as="h3">{t("teamUses")}</SectionLabel>
          <RadioGroup
            value={savedChoice?.key ?? ""}
            onValueChange={(key) => {
              const choice = choices.find((one) => one.key === key);
              if (choice) save.mutate({ identity: tool.identity, through: choice.through, account: choice.account });
            }}
            aria-label={t("teamUses")}
            className="gap-2"
          >
            {choices.map((choice) => (
              <div key={choice.key} className="relative flex items-center gap-3 rounded-[10px] border border-border/60 bg-card px-3 py-2.5 transition-colors hover:border-border has-[[data-state=checked]]:border-primary/60 has-[[data-state=checked]]:bg-primary/[0.03]">
                <Label htmlFor={`connect-uses-${choice.key}`} className="min-w-0 flex-1 cursor-pointer text-[13px] font-normal leading-[18px] after:absolute after:inset-0">
                  {choice.label}
                </Label>
                <RadioGroupItem id={`connect-uses-${choice.key}`} value={choice.key} disabled={save.isPending} className="relative" />
              </div>
            ))}
          </RadioGroup>
        </div>
      ) : null}
      {others.length > 0 && other ? (
        <div className="flex flex-col gap-2">
          <SectionLabel as="h3">{t("anotherWay")}</SectionLabel>
          <RadioGroup value={other.key} onValueChange={setChosenOther} aria-label={t("anotherWay")} className="gap-2">
            {others.map((option) => (
              <div
                key={option.key}
                data-testid={option.way ? wayTestId(option.way) : "way-another-account"}
                className="relative flex items-center gap-3 rounded-[10px] border border-border/60 bg-card px-3 py-2.5 transition-colors hover:border-border has-[[data-state=checked]]:border-primary/60 has-[[data-state=checked]]:bg-primary/[0.03]"
              >
                {option.way?.kind === "aggregator" ? null : (
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-[6px] bg-muted text-muted-foreground">
                    {option.way?.kind === "browser" ? <Globe className="size-3.5" aria-hidden /> : <Plug className="size-3.5" aria-hidden />}
                  </span>
                )}
                <Label htmlFor={`connect-other-${option.key}`} className="min-w-0 flex-1 cursor-pointer font-normal leading-[18px] after:absolute after:inset-0">
                  {option.way ? (
                    <WayBody way={option.way} t={ways} />
                  ) : (
                    <span className="flex flex-col">
                      <span className="text-[13px] font-medium text-foreground">{t("anotherAccount")}</span>
                      <span className="text-[12px] text-muted-foreground">{alias ? t("anotherAccountHint", { name: alias }) : t("anotherAccountNoName")}</span>
                    </span>
                  )}
                </Label>
                <RadioGroupItem id={`connect-other-${option.key}`} value={option.key} className="relative" />
              </div>
            ))}
          </RadioGroup>
          <div className="flex flex-wrap items-center justify-end gap-3">
            {awaiting ? (
              <p role="status" className="min-w-0 flex-1 text-[13px] text-foreground">
                {t("waitingForAccount", { tool: tool.name })}
              </p>
            ) : null}
            <Button disabled={busy || connect.isPending || (other.way === null && (status.isPending || awaiting !== null))} onClick={start}>
              {startLabel}
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
