"use client";
import { useTranslations } from "next-intl";
import { useMe } from "@/lib/api/me";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { FeedbackList, MailReceipts, type FeedbackItem } from "@hindsight-os/shared";
import { Button, Textarea, cn, RelativeTime } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { apiFetch } from "@/lib/api/client";
import { useConversations, useMailbox } from "@/lib/api/mailbox";
import { useAccessRequests } from "@/lib/api/access-requests";
import { RequestThread } from "./request-thread";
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
  const history = useQuery({
    queryKey: ["company", company.id, "mail-history"],
    enabled: view === "all" || view === "resolved" || !!rawItem,
    queryFn: ({ signal }) => apiFetch(`/companies/${company.id}/mailbox/history`, { schema: MailReceipts, signal }),
  });
  const team = params.get("team");
  const rows = mailbox.data?.rows ?? [];
  const items = conversations.data?.items ?? [];
  const aliases = conversations.data?.aliases ?? {};
  const selected = rawItem && (aliases[rawItem] ?? rows.find((row) => rawItem === "access_request:" + row.access?.id)?.key ?? rawItem);
  const selectedThread = items.find((item) => item.id === selected);
  const hasAccessThreads = Object.keys(aliases).some((key) => key.startsWith("access_request:"));
  const showAccessState = (view === "resolved" && hasAccessThreads) || selectedThread?.kind === "request";
  const accesses = useAccessRequests(company.id, { enabled: showAccessState, poll: true });
  const href = (v: View, id?: string) => {
    const search = new URLSearchParams({ view: v });
    if (team) search.set("team", team);
    if (id) search.set("item", id);
    return `/c/${company.slug}/inbox?${search}`;
  };
  const go = (v: View, id?: string) => router.push(href(v, id), { scroll: false });
  const teamRows = rows.filter((row) => !team || row.teamSlug === team);
  const teamItems = items.filter((item) => !team || item.teamSlug === team);
  const accessByThread = new Map(teamRows.flatMap((row) => {
    const id = row.access?.requestThreadId ?? aliases[row.key];
    return row.access && id ? [[id, row.access] as const] : [];
  }));
  for (const ask of accesses.data?.items ?? []) if (ask.requestThreadId) accessByThread.set(ask.requestThreadId, ask);
  const isBrowser = (id: string) => accessByThread.has(id) ||
    Object.entries(aliases).some(([key, mapped]) => mapped === id && /^(?:access_request|login):/.test(key));
  const isFeedback = (id: string) => feedback.data?.items.some((item) => aliases[item.id] === id && !item.outcome) ?? false;
  const isRequired = (item: (typeof items)[number]) => item.kind === "request" && item.needsAction && !accessByThread.get(item.id)?.verifying;
  const matches = (item: (typeof items)[number]) => {
    if (view === "all") return true;
    if (view === "messages") return item.kind === "private";
    if (item.kind !== "request") return false;
    if (view === "required") return isRequired(item);
    if (view === "browser") return isBrowser(item.id);
    if (view === "feedback") return isFeedback(item.id);
    return !(item.hasOpenAttempt ?? isRequired(item)) && !isFeedback(item.id) && !accessByThread.get(item.id)?.verifying;
  };
  const mapped = (row: (typeof rows)[number]) => {
    const id = aliases[row.key] ?? (row.access && (aliases[`access_request:${row.access.id}`] ?? row.access.requestThreadId));
    return !!id && items.some((item) => item.id === id);
  };
  const legacy = teamRows.filter((row) => !mapped(row));
  const needsActionCount = teamItems.filter(isRequired).length + legacy.filter((row) => row.view === "required" && !row.access?.verifying).length;
  const unreadCount = teamItems.filter((item) => item.unread).length;
  const list = teamItems.map((item) => ({
    id: item.id,
    subject: item.subject,
    by: item.kind === "private" ? [item.role, item.team].filter(Boolean).join(" · ") : [item.sender.role, item.sender.team].filter(Boolean).join(" · "),
    preview: messagePreview(item.preview),
    time: item.updatedAt,
    unread: item.unread,
    visible: matches(item),
    detail: item.kind === "private" ? (
      <>
        <MailConversation companyId={company.id} thread={item} onSent={(id) => go(view, id)} />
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
    const visible = view === "all" || (view === "required" && row.view === "required" && !row.access?.verifying) ||
      (view === "browser" && (!!row.access || row.source.kind === "login")) || (view === "messages" && row.view === "updates");
    list.push({
      id: row.key, subject: rowTitle(row),
      by: row.sender || (row.access ? t("browserSignIn") : t("teamRequest")),
      preview: row.access?.purpose ?? (row.source.kind === "task" ? row.source.item.task.description ?? "" : ""),
      time: row.since, unread: false, visible, detail: <MailDecision row={row} />,
    });
  }
  for (const item of feedback.data?.items ?? []) {
    if ((team && item.teamSlug !== team) || items.some((thread) => thread.id === aliases[item.id])) continue;
    list.push({
      id: item.id, subject: item.subject, by: item.sender || t("optionalFeedback"),
      preview: item.outcome ?? item.question, time: item.at, unread: false,
      visible: view === "all" || view === (item.outcome ? "resolved" : "feedback"), detail: <Feedback item={item} />,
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
  const visible = list.filter((item) => item.visible).sort((a, b) => b.time.localeCompare(a.time) || a.id.localeCompare(b.id));
  const active = selected ? list.find((row) => row.id === selected) : undefined;
  const compose = selected === "compose";
  const receipt = selected && history.data?.items.find((r) => selected.endsWith(":" + r.id));
  const fetching = mailbox.isPending || conversations.isPending || feedback.isPending || (view === "resolved" && accesses.isLoading);
  const error = mailbox.error ?? conversations.error ?? feedback.error ?? (view === "resolved" ? history.error ?? accesses.error : null);
  const heading = useRef<HTMLDivElement>(null);
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const returnFocus = useRef<string | null>(null);
  useEffect(() => {
    if (fetching || !window.matchMedia?.("(max-width: 767px)").matches) return;
    if (selected) heading.current?.focus();
    else if (returnFocus.current) {
      rowButtons.current.get(returnFocus.current)?.focus();
      returnFocus.current = null;
    }
  }, [fetching, selected]);
  return (
    <PageContainer>
      <PageHeader title={t("inbox")} />
      <div className="flex flex-wrap items-center gap-2" aria-label={t("inboxViews")}>
        {Object.entries(views).map(([key, label]) => (
          <Button key={key} variant={view === key ? "secondary" : "ghost"} aria-pressed={view === key} onClick={() => go(key as View)}>
            {t(label)}
            {key === "required" ? ` · ${needsActionCount}` : key === "all" && unreadCount ? ` · ${t("unreadCount", { count: unreadCount })}` : ""}
          </Button>
        ))}
        <Button className="ml-auto" onClick={() => go(view, "compose")}>
          {t("newMessage")}
        </Button>
      </div>
      {fetching ? (
        <CardSkeleton />
      ) : error ? (
        <ErrorState
          error={error}
          onRetry={() => {
            void mailbox.refetch();
            void conversations.refetch();
            void feedback.refetch();
            void history.refetch();
            if (showAccessState) void accesses.refetch();
          }}
        />
      ) : (
        <section className="grid overflow-hidden rounded-lg border border-border bg-card md:grid-cols-[minmax(15rem,32%)_1fr]">
          <aside className={cn("min-w-0 md:border-r md:border-border", selected && "hidden md:block")} aria-label={t(views[view])}>
            {visible.map((row) => (
              <button
                key={row.id}
                ref={(button) => { if (button) rowButtons.current.set(row.id, button); else rowButtons.current.delete(row.id); }}
                aria-current={active?.id === row.id}
                onClick={() => go(view, row.id)}
                className={cn("block w-full border-b border-border px-4 py-3 text-left hover:bg-muted", active?.id === row.id && "bg-muted")}
              >
                <span className="flex justify-between gap-2">
                  <strong>
                    {row.unread && <span aria-label={t("unread")} className="mr-2 text-primary">●</span>}
                    {row.subject}
                  </strong>
                  <small>
                    <RelativeTime at={row.time} />
                  </small>
                </span>
                <small className="mt-1 block truncate text-muted-foreground">{row.by}</small>
                {row.preview && <small className="block truncate text-muted-foreground">{row.preview}</small>}
              </button>
            ))}
            {!visible.length && (
              <p className="p-5 text-muted-foreground">{view === "required" ? t("yourTeamsHaveEverythingTheyNeed") : t("nothingHereYet")}</p>
            )}
          </aside>
          <article
            aria-label={t("readingPane")}
            className={cn("grid min-w-0 content-start gap-4 p-5 md:p-8", !selected && "hidden md:grid")}
            key={selected ?? active?.id}
          >
            <div ref={heading} tabIndex={-1} className="sr-only">{active?.subject ?? t(compose ? "newMessage" : "readingPane")}</div>
            <Button variant="ghost" className="justify-self-start md:hidden" onClick={() => {
              returnFocus.current = selected;
              go(view);
            }}>
              {t("backToInbox")}
            </Button>
            {compose ? (
              <MailConversation companyId={company.id} thread={null} onSent={(id) => go(view, id)} />
            ) : active ? (
              <>
                {selectedThread?.kind !== "private" && (
                  <h2 className="text-xl font-semibold">{active.subject}</h2>
                )}
                {active.detail}
              </>
            ) : receipt ? (
              <>
                <h2 className="text-xl font-semibold">{receipt.title}</h2>
                <p>{[receipt.outcome.replaceAll("_", " "), receipt.actor, new Date(receipt.at).toLocaleString()].filter(Boolean).join(" · ")}</p>
                {receipt.taskId && <RequestDiscussion taskId={receipt.taskId} />}
              </>
            ) : selected ? (
              <p>{t("thisItemIsNoLongerInThisView")}</p>
            ) : <p className="text-sm text-muted-foreground">{t("chooseConversation")}</p>}
          </article>
        </section>
      )}
    </PageContainer>
  );
}
