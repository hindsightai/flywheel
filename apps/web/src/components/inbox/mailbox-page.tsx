"use client";
import { agentLabel } from "./agent-label";
import { useAgents } from "@/lib/api/agents";
import { MailOpen, SquarePen, UsersRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTeams } from "@/lib/api/teams";
import { readLastTeam } from "@/lib/last-team";
import { inMailboxTeam, conversationIdForRow, inboxActionIds } from "@/lib/inbox-actions";
import { useMe } from "@/lib/api/me";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { FeedbackList, MailReceipts, type FeedbackItem, type RequestThreadSummary } from "@hindsightai/shared";
import { Button, Textarea, cn, RelativeTime, Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@hindsightai/ui";
import { useRouter } from "@/i18n/navigation";
import { useShell } from "@/components/shell/shell-context";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { apiFetch } from "@/lib/api/client";
import { useConversations, useMailbox } from "@/lib/api/mailbox";
import { useAccessRequests } from "@/lib/api/access-requests";
import { RequestThread } from "./request-thread";
import { NewMessage, useNewMessageDraft } from "./new-message";
import { MailConversation } from "./mail-conversation";
import { MailConnection, MailDecision, RequestDiscussion, rowTitle } from "./mail-decision";

function Feedback({ item }: { item: FeedbackItem }) {
  const t = useTranslations("mailbox");
  const company = useCompany(),
    client = useQueryClient();
  const [body, setBody] = useState("");
  const boss = useMe().data?.user.id;
  const key = ["feedback", company.id, boss, item.id].join(":");
  useEffect(() => {
    setBody(sessionStorage.getItem(key) ?? "");
  }, [key]);
  const submit = useMutation({
    mutationFn: (text: string | null) => apiFetch(`/companies/${company.id}/mailbox/feedback/${item.id}`, { method: "POST", body: { body: text } }),
    onSuccess: () => {
      sessionStorage.removeItem(key);
      setBody("");
      void client.invalidateQueries({ queryKey: ["company", company.id] });
    },
  });
  return (
    <div className="grid gap-4">
      <p>{item.course || t("theTeamCanKeepWorkingWhileYouConsiderThis")}</p>
      <p className="whitespace-pre-line">{item.question}</p>
      {item.connection && !item.outcome && <MailConnection taskId={item.taskId} />}
      {item.outcome ? (
        <>
          <p>{item.outcome}</p>
          {body && (
            <label>
              {t("yourUnsentFeedback")}
              <Textarea value={body} readOnly />
            </label>
          )}
        </>
      ) : (
        <>
          <label>
            {t("optionalFeedback")}
            <Textarea
              maxLength={4000}
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                sessionStorage.setItem(key, e.target.value);
              }}
            />
          </label>
          <div className="flex gap-2">
            <Button disabled={submit.isPending || !body.trim()} onClick={() => submit.mutate(body)}>
              {t("giveFeedback")}
            </Button>
            <Button variant="outline" disabled={submit.isPending} onClick={() => submit.mutate(null)}>
              {t("dismiss")}
            </Button>
          </div>
        </>
      )}
      {submit.error && <p role="alert">{submit.error.message}</p>}
    </div>
  );
}

const views = {
  all: "allConversations",
  required: "needsAction",
  messages: "messages",
  feedback: "optionalFeedback",
  browser: "browserRequests",
  resolved: "resolved",
} as const;
type View = keyof typeof views;

function messagePreview(body: string) {
  return body
    .replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+)/gm, "")
    .replace(/(\*\*|__|~~|\x60)(.+?)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
}
export function MailboxPage() {
  const t = useTranslations("mailbox");
  const company = useCompany(),
    router = useRouter(),
    params = useSearchParams();
  const mailbox = useMailbox(company.id);
  const conversations = useConversations(company.id);
  const feedback = useQuery({
    queryKey: ["company", company.id, "mail-feedback"],
    refetchInterval: 15000,
    queryFn: ({ signal }) => apiFetch(`/companies/${company.id}/mailbox/feedback`, { schema: FeedbackList, signal }),
  });
  const requested = params.get("view") ?? "all";
  const view: View = Object.hasOwn(views, requested) ? (requested as View) : "all";
  const rawItem = params.get("item");
  const linkedAttempt = params.get("attempt");
  const history = useQuery({
    queryKey: ["company", company.id, "mail-history"],
    enabled: view === "all" || view === "resolved" || !!rawItem,
    queryFn: ({ signal }) => apiFetch(`/companies/${company.id}/mailbox/history`, { schema: MailReceipts, signal }),
  });
  const teams = useTeams(company.id);
  const rows = mailbox.data?.rows ?? [];
  const agents = useAgents(company.id);
  const byId = new Map(agents.data?.map(agent => [agent.id, agent]));
  const items = conversations.data?.items ?? [];
  const aliases = conversations.data?.aliases ?? {};
  const selected = rawItem && (aliases[rawItem] ?? rows.find((row) => rawItem === "access_request:" + row.access?.id)?.key ?? rawItem);
  const selectedThread = items.find((item) => item.id === selected);
  const availableTeams = teams.data?.items ?? [];
  const lastTeam = readLastTeam(company.slug);
  const currentTeam = availableTeams.find((entry) => entry.slug === lastTeam) ?? availableTeams[0];
  const linkedItem = selectedThread ?? rows.find((row) => row.key === selected)
    ?? feedback.data?.items.find((item) => item.id === selected)
    ?? history.data?.items.find((item) => selected === item.id || selected?.endsWith(":" + item.id));
  // A bare item link from a notification or a freshly sent message opens in its own team.
  const defaultTeam = rawItem && rawItem !== "compose" ? linkedItem?.teamSlug : currentTeam?.slug;
  const requestedTeam = params.get("team");
  const team = requestedTeam === "" ? "" : availableTeams.find((entry) => entry.slug === requestedTeam)?.slug ?? defaultTeam ?? "";
  const composeTeam = availableTeams.find(entry => entry.slug === team) ?? currentTeam;
  const draft = useNewMessageDraft(company.id, composeTeam, rawItem === "compose" ? params.get("updateFrom") : null, rawItem === "compose" ? params.get("toAgent") : null);
  const { setInboxTeam } = useShell();
  useEffect(() => {
    setInboxTeam(team);
    return () => setInboxTeam(null);
  }, [setInboxTeam, team]);
  const hasAccessThreads = Object.keys(aliases).some((key) => key.startsWith("access_request:"));
  const showAccessState = (view === "resolved" && hasAccessThreads) || (selectedThread?.kind === "request" || !!selectedThread?.decisions?.length);
  const accesses = useAccessRequests(company.id, { enabled: showAccessState, poll: true });
  const href = (v: View, id?: string, scope: string | null = team) => {
    const search = new URLSearchParams({ view: v });
    if (scope !== null) search.set("team", scope);
    if (id) search.set("item", id);
    return `/c/${company.slug}/inbox?${search}`;
  };
  const go = (v: View, id?: string) => router.push(href(v, id), { scroll: false });
  const teamRows = rows.filter((row) => inMailboxTeam(row, team));
  const teamItems = items.filter((item) => !team || item.teamSlug === team);
  const accessByThread = new Map(teamRows.flatMap((row) => {
    const id = row.access?.requestThreadId ?? aliases[row.key];
    return row.access && id ? [[id, row.access] as const] : [];
  }));
  for (const ask of accesses.data?.items ?? []) if (ask.requestThreadId) accessByThread.set(ask.requestThreadId, ask);
  const isBrowser = (id: string) => accessByThread.has(id) ||
    Object.entries(aliases).some(([key, mapped]) => mapped === id && /^(?:access_request|login):/.test(key));
  const isFeedback = (id: string) => feedback.data?.items.some((item) => aliases[item.id] === id && !item.outcome) ?? false;
  const required = inboxActionIds(team, conversations.data, rows, accesses.data?.items ?? []);
  const isRequired = (item: (typeof items)[number]) => required.has(item.id);
  const matches = (item: (typeof items)[number], filter = view) => {
    if (filter === "all") return item.kind !== "request" || !item.expiredFeedback;
    if (filter === "messages") return item.kind === "private";
    if (filter === "required") return isRequired(item);
    if (filter === "browser") return isBrowser(item.id);
    if (filter === "feedback") return isFeedback(item.id);
    if (item.kind === "private") return !!item.decisions?.length && item.decisions.every(d => !d.hasOpenAttempt && !d.waitingReason && accessByThread.get(d.id)?.status !== "pending");
    return !item.waitingReason && !(item.hasOpenAttempt ?? isRequired(item)) && !isFeedback(item.id) && accessByThread.get(item.id)?.status !== "pending";
  };
  // A notification opened from Needs action can close while the boss is reading it.
  const resolvedHref = selectedThread?.kind === "request" && (view === "required" || (selectedThread.expiredFeedback && (view === "all" || view === "feedback"))) &&
    selectedThread.hasOpenAttempt === false && (!team || selectedThread.teamSlug === team) && matches(selectedThread, "resolved")
    ? href("resolved", selectedThread.id) : null;
  useEffect(() => {
    if (!linkedAttempt && resolvedHref && !teams.isPending && !accesses.isPending && !feedback.isPending) router.replace(resolvedHref, { scroll: false });
  }, [linkedAttempt, resolvedHref, teams.isPending, accesses.isPending, feedback.isPending, router]);
  const mapped = (row: (typeof rows)[number]) => {
    const id = conversationIdForRow(row, aliases);
    return !!id && items.some((item) => item.id === id);
  };
  const legacy = teamRows.filter((row) => !mapped(row));
  const needsActionCount = required.size;
  const selectView = (next: View) => {
    // Only a deliberate filter click may open a request. Incoming mail must
    // never change the reader, and a phone needs the list for navigation.
    if (window.innerWidth >= 768 && !linkedAttempt && selected !== "compose") {
      if (selectedThread && teamItems.includes(selectedThread) && matches(selectedThread, next)) return go(next, selectedThread.id);
      if (next === "required" && required.size === 1) return go(next, [...required][0]);
    }
    go(next);
  };
  const unreadCount = teamItems.filter((item) => item.unread).length;
  const waitingLabel = (thread: RequestThreadSummary | undefined) => thread?.waitingReason
    ? t(thread.waitingReason === "feedback" ? "feedbackDelivered" : thread.waitingReason === "request_changes" ? "waitingForChanges" : "waitingForReply", { role: thread.ownerRole || t("agentSender") })
    : null;
  const list = teamItems.map((item) => ({
    id: item.id,
    subject: item.kind === "request" && item.decisionRecorded && !item.hasOpenAttempt ? messagePreview(item.preview) || item.subject : item.subject,
    by: waitingLabel(item.kind === "request" ? item : item.decisions?.find(d => d.waitingReason)) ?? (item.kind === "private" ? [agentLabel(byId.get(item.agentId), item.role), item.team].filter(Boolean).join(" · ") : [item.viaOwner && item.ownerRole ? t("viaFlywheel", { role: item.ownerRole }) : item.sender.kind === "agent" ? agentLabel(byId.get(item.sender.id), item.sender.role) : item.sender.role, item.sender.team].filter(Boolean).join(" · ")),
    preview: item.kind === "request" && item.inactiveTaskNotice ? t("taskNoticeEnded") : item.kind === "request" && item.decisionRecorded && !item.hasOpenAttempt ? "" : item.kind === "request" && item.expiredFeedback ? feedback.data?.items.find(invite => aliases[invite.id] === item.id)?.outcome ?? t("feedbackEnded") : messagePreview(item.preview),
    time: item.updatedAt,
    unread: item.unread,
    visible: matches(item),
    detail: item.kind === "private" ? (
      <>
        <MailConversation companyId={company.id} thread={item} showComposer={!item.decisions?.some(d => d.hasOpenAttempt || d.waitingReason)} onSent={(id) => go(view, id)}
          decisions={item.decisions ?? []} renderDecision={(id, messageId, controlsHost) =>
            <RequestThread id={id} embedded controlsHost={controlsHost} feedbackItems={feedback.data?.items} messageId={messageId} rows={rows} access={accessByThread.get(id)} returnTo={href(view, item.id)} />} />
        {item.introductionFor && teamRows
          .filter((row) => row.view === "required" && row.businessFunctionId === item.introductionFor)
          .map((row) => (
            <Button variant="outline" key={row.key} className="justify-self-start" onClick={() => go("required", aliases[row.key] ?? row.key)}>
              {rowTitle(row)}
            </Button>
          ))}
      </>
    ) : <RequestThread id={item.id} rows={rows} access={accessByThread.get(item.id)}
      feedback={feedback.data?.items.find((invitation) => aliases[invitation.id] === item.id)} returnTo={href(view, item.id)} />,
  }));
  for (const row of legacy) {
    const visible = view === "all" || (view === "required" && required.has(row.key)) ||
      (view === "browser" && (!!row.access || row.source.kind === "login")) || (view === "messages" && row.view === "updates");
    list.push({
      id: row.key, subject: rowTitle(row),
      by: row.sender || (row.access ? t("browserSignIn") : t("teamRequest")),
      preview: row.source.kind === "harness" ? t("waitingForHarness", { count: row.source.taskCount }) : row.source.kind === "publication" ? t("manualPublication") : row.access?.purpose ?? (row.source.kind === "task" ? row.source.item.task.description ?? "" : ""),
      time: row.since, unread: false, visible, detail: <MailDecision row={row} />,
    });
  }
  for (const item of feedback.data?.items ?? []) {
    if ((team && item.teamSlug !== team) || items.some((thread) => thread.id === aliases[item.id])) continue;
    list.push({
      id: item.id, subject: item.subject, by: item.sender || t("optionalFeedback"),
      preview: item.outcome ?? item.question, time: item.at, unread: false,
      visible: (view === "all" && !item.expiredFeedback) || view === (item.outcome ? "resolved" : "feedback"), detail: <Feedback item={item} />,
    });
  }
  for (const receipt of history.data?.items ?? []) {
    if ((team && receipt.teamSlug !== team) || items.some((thread) => thread.id === aliases[receipt.id])) continue;
    list.push({
      id: receipt.id, subject: receipt.title, by: receipt.actor ?? "", preview: receipt.outcome.replaceAll("_", " "), time: receipt.at, unread: false,
      visible: view === "resolved" || view === "all", detail: (
        <>
          <p>{[receipt.outcome.replaceAll("_", " "), receipt.actor, new Date(receipt.at).toLocaleString()].filter(Boolean).join(" · ")}</p>
          {receipt.taskId && <RequestDiscussion taskId={receipt.taskId} />}
        </>
      ),
    });
  }
  const visible = list.filter((item) => item.visible).sort((a, b) =>
    Number(required.has(b.id)) - Number(required.has(a.id)) ||
    b.time.localeCompare(a.time) || a.id.localeCompare(b.id));
  const active = selected ? list.find((row) => row.id === selected) : undefined;
  const compose = selected === "compose";
  const receipt = selected && history.data?.items.find((r) => (!team || r.teamSlug === team) && selected.endsWith(":" + r.id));
  const fetching = teams.isPending || mailbox.isPending || conversations.isPending || feedback.isPending || (view === "resolved" && accesses.isLoading);
  const error = teams.error ?? mailbox.error ?? conversations.error ?? feedback.error ?? (view === "resolved" ? history.error ?? accesses.error : null);
  const heading = useRef<HTMLDivElement>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const returnFocus = useRef<string | null>(null);
  useEffect(() => {
    if (fetching || !window.matchMedia?.("(max-width: 767px)").matches) return;
    if (selected) heading.current?.focus({ preventScroll: true });
    else if (returnFocus.current) {
      rowButtons.current.get(returnFocus.current)?.focus();
      returnFocus.current = null;
    }
  }, [fetching, selected]);
  return (
    <PageContainer className="inbox-layout min-h-0 flex-1 max-sm:px-2 max-sm:py-2">
      <PageHeader className="max-sm:-mx-2 max-sm:-mt-2 max-sm:px-2" title={t("inbox")} actions={
        <Button size="sm" onClick={() => go(view, "compose")}><SquarePen aria-hidden className="size-4" />{t("newMessage")}</Button>
      } />
      <div className={cn("flex shrink-0 items-center justify-between gap-x-3 border-b border-border", selected && "hidden md:flex")}>
        <nav className="flex min-w-0 gap-4 overflow-x-auto md:gap-6" aria-label={t("inboxViews")}>
          {Object.entries(views).map(([key, label]) => (
            <button type="button" key={key} aria-pressed={view === key} onClick={() => selectView(key as View)}
              className={cn("flex shrink-0 items-center gap-1.5 border-b-2 border-transparent px-1 py-3 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-offset-[-3px]",
                view === key && "border-foreground text-foreground")}>
              {t(label)}
              {!teams.isPending && (key === "required" || (key === "all" && unreadCount > 0)) ? (
                <span className="rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums">
                  <span className="sr-only"> · </span>{key === "required" ? needsActionCount : t("unreadCount", { count: unreadCount })}
                </span>
              ) : null}
            </button>
          ))}
        </nav>
        <div className="ml-auto max-w-[45%] shrink-0 py-1">
          <Select value={team || "*"} disabled={teams.isPending}
            onValueChange={(value) => router.push(href(view, undefined, value === "*" ? "" : value), { scroll: false })}>
            <SelectTrigger aria-label={t("team")} className="h-9 w-auto max-w-full sm:max-w-52 gap-2 rounded-md border-transparent bg-transparent px-3 text-sm font-medium shadow-none hover:border-transparent hover:bg-muted/60">
              <UsersRound aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-left"><SelectValue /></span>
            </SelectTrigger>
            <SelectContent align="end" className="min-w-48 max-w-[calc(100vw-2rem)]">
              <SelectItem value="*">{t("allTeams")}</SelectItem>
              {availableTeams.length > 0 && <SelectSeparator />}
              {availableTeams.map((entry) => <SelectItem key={entry.id} value={entry.slug}>{entry.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      {fetching ? (
        <CardSkeleton />
      ) : error ? (
        <ErrorState
          error={error}
          onRetry={() => {
            void teams.refetch();
            void mailbox.refetch();
            void conversations.refetch();
            void feedback.refetch();
            void history.refetch();
            if (showAccessState) void accesses.refetch();
          }}
        />
      ) : (
        <section className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] overflow-hidden rounded-lg border border-border bg-card md:grid-cols-[minmax(14rem,29%)_minmax(0,1fr)]">
          <aside className={cn("relative min-w-0 overflow-y-auto overscroll-contain bg-muted/25 md:border-r md:border-border", selected && "hidden md:block")} aria-label={t(views[view])}>
            {(compose || draft.hasContent) && <button type="button" aria-current={compose} onClick={() => go(view, "compose")}
              className={cn("grid w-full gap-1 border-b border-border px-5 py-4 text-left hover:bg-muted/70", compose && "bg-primary/[0.07]")}>
              <span className="text-xs font-medium text-muted-foreground">{t("draftLabel")}</span>
              <span className="truncate text-sm font-semibold">{draft.fields.subject || t("newMessage")}</span>
              {draft.fields.body && <span className="truncate text-xs text-muted-foreground">{draft.fields.body}</span>}
            </button>}
            {visible.map((row) => (
              <button
                key={row.id}
                ref={(button) => { if (button) rowButtons.current.set(row.id, button); else rowButtons.current.delete(row.id); }}
                aria-current={active?.id === row.id}
                onClick={() => go(view, row.id)}
                className={cn("grid w-full gap-1.5 border-b border-border px-5 py-4 text-left hover:bg-muted/70 focus-visible:outline-offset-[-3px]", active?.id === row.id && "bg-primary/[0.07]")}
              >
                <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                  {row.unread && <span role="img" aria-label={t("unread")} className="size-2 shrink-0 rounded-full bg-primary" />}
                  <span className="min-w-0 flex-1 truncate font-medium">{row.by}</span>
                  {required.has(row.id) && <span className="shrink-0 rounded bg-warning/10 px-1.5 py-0.5 text-[11px] font-medium text-warning-text">{t("needsAction")}</span>}
                  <span className="shrink-0 tabular-nums"><RelativeTime at={row.time} /></span>
                </span>
                <span className={cn("line-clamp-2 text-sm leading-snug", row.unread || active?.id === row.id ? "font-semibold" : "font-medium")}>{row.subject}</span>
                {row.preview && <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">{row.preview}</span>}
              </button>
            ))}
            {!visible.length && !compose && !draft.hasContent && (
              <p className="p-5 text-muted-foreground">{view === "required" ? t("yourTeamsHaveEverythingTheyNeed") : t("nothingHereYet")}</p>
            )}
          </aside>
          <article
            data-inbox-pane=""
            aria-label={t("readingPane")}
            className={cn("relative mx-auto grid w-full min-w-0 max-w-[50rem] content-start overflow-y-auto overscroll-contain gap-3 p-3 sm:gap-5 sm:p-5 lg:px-10 lg:py-8", !selected && "hidden md:grid")}
            key={selected ?? active?.id}
          >
            <div ref={heading} tabIndex={-1} className="sr-only">{active?.subject ?? t(compose ? "newMessage" : "readingPane")}</div>
            {!compose && <Button variant="ghost" className="justify-self-start md:hidden" onClick={() => {
              returnFocus.current = selected;
              go(view);
            }}>
              {t("backToInbox")}
            </Button>}
            {compose ? (
              <NewMessage companyId={company.id} draft={draft} teamSlug={composeTeam?.slug ?? ""} onClose={() => go(view)} onSent={(id) => router.push(href(view, id, team ? null : ""), { scroll: false })} />
            ) : rawItem && linkedAttempt ? (
              <RequestThread id={rawItem} pinned={{ attempt: linkedAttempt, revision: params.get("revision") }} rows={rows} access={accessByThread.get(rawItem)} returnTo={href("all", selected ?? rawItem)} />
            ) : active ? (
              <>
                {!selectedThread && (
                  <h2 className="text-balance text-xl font-semibold leading-tight tracking-tight sm:text-2xl">{active.subject}</h2>
                )}
                {active.detail}
              </>
            ) : receipt ? (
              <>
                <h2 className="text-balance text-2xl font-semibold leading-tight tracking-tight">{receipt.title}</h2>
                <p>{[receipt.outcome.replaceAll("_", " "), receipt.actor, new Date(receipt.at).toLocaleString()].filter(Boolean).join(" · ")}</p>
                {receipt.taskId && <RequestDiscussion taskId={receipt.taskId} />}
              </>
            ) : selected ? (
              <p>{t("thisItemIsNoLongerInThisView")}</p>
            ) : <div className="grid min-h-64 place-content-center justify-items-center gap-3 text-sm text-muted-foreground"><MailOpen aria-hidden className="size-7" strokeWidth={1.5} /><p>{t("chooseConversation")}</p></div>}
          </article>
        </section>
      )}
    </PageContainer>
  );
}
