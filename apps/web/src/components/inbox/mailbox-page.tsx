"use client";
import { useTranslations } from "next-intl";
import { useMe } from "@/lib/api/me";
import { useEffect, useState } from "react";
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
import { useMailbox, useMailThreads } from "@/lib/api/mailbox";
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
  required: "needsAction",
  messages: "messages",
  feedback: "optionalFeedback",
  browser: "browserRequests",
  resolved: "resolved",
} as const;
type View = keyof typeof views;
export function MailboxPage() {
  const t = useTranslations("mailbox");
  const company = useCompany(),
    router = useRouter(),
    params = useSearchParams();
  const mailbox = useMailbox(company.id),
    threads = useMailThreads(company.id);
  const feedback = useQuery({
    queryKey: ["company", company.id, "mail-feedback"],
    refetchInterval: 15000,
    queryFn: ({ signal }) => apiFetch(`/companies/${company.id}/mailbox/feedback`, { schema: FeedbackList, signal }),
  });
  const requested = params.get("view") ?? "required";
  const view: View = Object.hasOwn(views, requested) ? (requested as View) : "required";
  const history = useQuery({
    queryKey: ["company", company.id, "mail-history"],
    enabled: view === "resolved" || ((view === "required" || view === "browser") && !!params.get("item")),
    queryFn: ({ signal }) => apiFetch(`/companies/${company.id}/mailbox/history`, { schema: MailReceipts, signal }),
  });
  const team = params.get("team");
  const rawItem = params.get("item");
  const selected = mailbox.data?.rows.find((row) => row.access && rawItem === "access_request:" + row.access.id)?.key ?? rawItem;
  const go = (v: View, id?: string) =>
    router.push(
      `/c/${company.slug}/inbox?view=${v}${team ? "&team=" + encodeURIComponent(team) : ""}${id ? "&item=" + encodeURIComponent(id) : ""}`,
      { scroll: false },
    );
  const list = (mailbox.data?.rows ?? [])
    .filter((row) => !team || row.teamSlug === team)
    .filter((row) =>
      view === "browser"
        ? !!row.access || row.source.kind === "login"
        : view === "messages"
          ? row.view === "updates"
          : view === "required" && row.view === "required",
    )
    .map((row) => ({
      id: row.key,
      subject: rowTitle(row),
      by:
        row.sender ||
        (row.access
          ? t("browserSignIn")
          : row.source.kind === "decision" && row.source.decision.kind === "question"
            ? t("request")
            : t("teamRequest")),
      time: row.since,
      unread: false,
      detail: <MailDecision row={row} />,
    }));
  if (view === "messages")
    for (const thread of threads.data?.items ?? [])
      if (!team || thread.teamSlug === team)
        list.push({
          id: thread.id,
          subject: thread.subject,
          by: [thread.role, thread.team, thread.preview].filter(Boolean).join(" · "),
          time: thread.updatedAt,
          unread: thread.unread,
          detail: (
            <>
              <MailConversation companyId={company.id} thread={thread} onSent={(id) => go("messages", id)} />
              {thread.introductionFor &&
                mailbox.data?.rows
                  .filter((r) => r.view === "required" && r.businessFunctionId === thread.introductionFor)
                  .map((r) => (
                    <Button variant="outline" key={r.key} className="justify-self-start" onClick={() => go("required", r.key)}>
                      {rowTitle(r)}
                    </Button>
                  ))}
            </>
          ),
        });
  if (view === "feedback" || view === "resolved")
    for (const item of feedback.data?.items ?? [])
      if ((!team || item.teamSlug === team) && Boolean(item.outcome) === (view === "resolved"))
        list.push({
          id: item.id,
          subject: item.subject,
          by: item.outcome ?? (item.sender || t("optionalFeedback")),
          time: item.at,
          unread: false,
          detail: <Feedback item={item} />,
        });
  if (view === "resolved")
    for (const receipt of history.data?.items ?? [])
      if (!team || receipt.teamSlug === team)
        list.push({
          id: receipt.id,
          subject: receipt.title,
          by: receipt.outcome.replaceAll("_", " "),
          time: receipt.at,
          unread: false,
          detail: (
            <>
              <p>{[receipt.outcome.replaceAll("_", " "), receipt.actor, new Date(receipt.at).toLocaleString()].filter(Boolean).join(" · ")}</p>
              {receipt.taskId && <RequestDiscussion taskId={receipt.taskId} />}
            </>
          ),
        });
  if (view === "messages" || view === "resolved") list.sort((a, b) => b.time.localeCompare(a.time));
  const heldFeedback = view === "feedback" ? feedback.data?.items.find((i) => i.id === selected && i.outcome) : null;
  const active = list.find((row) => row.id === selected) ?? (!selected && view !== "messages" ? list[0] : undefined);
  const compose = selected === "compose" && view === "messages";
  const receipt = selected && history.data?.items.find((r) => selected.endsWith(":" + r.id));
  const fetching = mailbox.isPending || threads.isPending || feedback.isPending;
  const error = mailbox.error ?? threads.error ?? feedback.error ?? (view === "resolved" ? history.error : null);
  return (
    <PageContainer>
      <PageHeader title={t("inbox")} />
      <div className="flex flex-wrap items-center gap-2" aria-label={t("inboxViews")}>
        {Object.entries(views).map(([key, label]) => (
          <Button key={key} variant={view === key ? "secondary" : "ghost"} aria-pressed={view === key} onClick={() => go(key as View)}>
            {t(label)}
            {key === "required" && mailbox.data
              ? " · " + mailbox.data.rows.filter((r) => r.view === "required" && (!team || r.teamSlug === team)).length
              : ""}
          </Button>
        ))}
        <Button className="ml-auto" onClick={() => go("messages", "compose")}>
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
            void threads.refetch();
            void feedback.refetch();
            void history.refetch();
          }}
        />
      ) : (
        <section className="grid overflow-hidden rounded-lg border border-border bg-card md:grid-cols-[minmax(15rem,32%)_1fr]">
          <aside className={cn("min-w-0 md:border-r md:border-border", selected && "hidden md:block")} aria-label={t(views[view])}>
            {list.map((row) => (
              <button
                key={row.id}
                aria-current={active?.id === row.id}
                onClick={() => go(view, row.id)}
                className={cn("block w-full border-b border-border px-4 py-3 text-left hover:bg-muted", active?.id === row.id && "bg-muted")}
              >
                <span className="flex justify-between gap-2">
                  <strong>
                    {row.unread ? "● " : ""}
                    {row.subject}
                  </strong>
                  <small>
                    <RelativeTime at={row.time} />
                  </small>
                </span>
                <small className="block truncate text-muted-foreground">{row.by}</small>
              </button>
            ))}
            {!list.length && (
              <p className="p-5 text-muted-foreground">{view === "required" ? t("yourTeamsHaveEverythingTheyNeed") : t("nothingHereYet")}</p>
            )}
          </aside>
          <article
            aria-label={t("readingPane")}
            className={cn("grid min-w-0 content-start gap-4 p-5 md:p-8", !selected && "hidden md:grid")}
            key={selected ?? active?.id}
          >
            <Button variant="ghost" className="justify-self-start md:hidden" onClick={() => go(view)}>
              {t("backToInbox")}
            </Button>
            {compose ? (
              <MailConversation companyId={company.id} thread={null} onSent={(id) => go("messages", id)} />
            ) : active ? (
              <>
                {!(view === "messages" && threads.data?.items.some((thread) => thread.id === active.id)) && (
                  <h2 className="text-xl font-semibold">{active.subject}</h2>
                )}
                {active.detail}
              </>
            ) : heldFeedback ? (
              <Feedback item={heldFeedback} />
            ) : receipt ? (
              <>
                <h2 className="text-xl font-semibold">{receipt.title}</h2>
                <p>{[receipt.outcome.replaceAll("_", " "), receipt.actor, new Date(receipt.at).toLocaleString()].filter(Boolean).join(" · ")}</p>
                {receipt.taskId && <RequestDiscussion taskId={receipt.taskId} />}
              </>
            ) : selected ? (
              <p>{t("thisItemIsNoLongerInThisView")}</p>
            ) : null}
          </article>
        </section>
      )}
    </PageContainer>
  );
}
