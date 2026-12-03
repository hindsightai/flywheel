"use client";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  heldRequestFacts,
  heldRequestTitle,
  BrowserSignIn,
  type InboxDecision,
  type MailboxRow,
  type AccessRequest,
  type AccessRequestSignInResult,
} from "@hindsight-os/shared";
import { Button, Input } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { InteractionCard } from "@/components/tasks/interaction-card";
import { TaskBrowserPanel } from "@/components/tasks/task-browser-panel";
import { CommentComposer } from "@/components/tasks/comment-composer";
import { BudgetIncidentCard } from "@/components/budgets/budget-incident-card";
import { TrustOffer } from "@/components/teams/stop-asking";
import { useAcceptRule, useRemoveRule } from "@/lib/api/rules";
import { useSignInForAccessRequest, useDeclineAccessRequest, useUseSavedLogin } from "@/lib/api/access-requests";
import { apiFetch } from "@/lib/api/client";
import { reviewHref } from "@/components/nav-items";
import { useSignInBrowserIdentity } from "@/lib/api/browser-identities";
import { useTask, useThread } from "@/lib/api/tasks";
import { RequestRow } from "@/components/connectors/access-requests-list";
import { ConnectPanel } from "@/components/tasks/connect-panel";

export function rowTitle(row: MailboxRow) {
  const src = row.source;
  if (src.kind === "login") return "Sign in again to " + src.name;
  if (src.kind === "rule") return src.rule.text;
  if (src.kind === "task") return src.item.task.title;
  const d = src.decision;
  switch (d.kind) {
    case "question": {
      const held = d.interaction.kind === "approve" ? heldRequestFacts(d.interaction.payload) : null;
      return held ? heldRequestTitle(held, row.sender?.split(" · ")[0] ?? null) : d.interaction.title;
    }
    case "access_request":
      return d.request.account;
    case "budget_incident":
      return d.incident.scopeName + " budget";
    case "promotion":
      return d.promotion.title;
    case "secret_proposal":
      return d.proposal.name || d.proposal.key;
  }
}
function readBrowser(key: string) {
  if (typeof window === "undefined") return undefined;
  try {
    return BrowserSignIn.safeParse(JSON.parse(sessionStorage.getItem(key) ?? "null")).data;
  } catch {
    return undefined;
  }
}
function SavedLogin({ source }: { source: Extract<MailboxRow["source"], { kind: "login" }> }) {
  const t = useTranslations("mailbox");
  const company = useCompany(),
    cache = useQueryClient();
  const start = useSignInBrowserIdentity(company.id, source.connectionId);
  const key = ["company", company.id, "mail-login", source.identityId];
  const [session, setSession] = useState(() => cache.getQueryData<BrowserSignIn>(key) ?? readBrowser(key.join(":")));
  const [open, setOpen] = useState(false);
  if (open && session)
    return (
      <>
        <Button variant="outline" onClick={() => setOpen(false)}>
          {t("backToRequest")}
        </Button>
        <TaskBrowserPanel
          companyId={company.id}
          taskId={session.taskId}
          browserId={session.browserId}
          onReopen={(next) => {
            setSession(next);
            cache.setQueryData(key, next);
            sessionStorage.setItem(key.join(":"), JSON.stringify(next));
          }}
          onDone={() => {
            setOpen(false);
            void cache.invalidateQueries({ queryKey: ["company", company.id] });
          }}
        />
      </>
    );
  return (
    <Button
      disabled={start.isPending}
      onClick={() => {
        if (session) {
          setOpen(true);
          return;
        }
        start.mutate(source.identityId, {
          onSuccess: (data) => {
            sessionStorage.setItem(key.join(":"), JSON.stringify(data));
            cache.setQueryData(key, data);
            setSession(data);
            setOpen(true);
          },
        });
      }}
    >
      {session ? t("resumeBrowser") : t("openBuiltInBrowser")}
    </Button>
  );
}
function BrowserRequest({ ask }: { ask: AccessRequest }) {
  const t = useTranslations("mailbox");
  const company = useCompany();
  const start = useSignInForAccessRequest(company.id);
  const saved = useUseSavedLogin(company.id);
  const decline = useDeclineAccessRequest(company.id);
  const cache = useQueryClient();
  const key = ["company", company.id, "mail-browser", ask.id];
  const [session, setSession] = useState(() => cache.getQueryData<AccessRequestSignInResult>(key) ?? readBrowser(key.join(":")));
  const [open, setOpen] = useState(false);
  const remember = (next: AccessRequestSignInResult) => {
    sessionStorage.setItem(key.join(":"), JSON.stringify(next));
    cache.setQueryData(key, next);
    setSession(next);
    setOpen(true);
  };
  if (!session && !ask.origins.length && ask.ways)
    return (
      <ul>
        <RequestRow
          companyId={company.id}
          slug={company.slug}
          request={ask}
          onBrowser={remember}
          returnTo={`/c/${company.slug}/inbox?view=browser&item=access_request:${ask.id}`}
        />
      </ul>
    );
  return (
    <section className="grid gap-3">
      <p>{ask.purpose}</p>
      {open && session ? (
        <>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t("backToRequest")}
          </Button>
          <TaskBrowserPanel
            companyId={company.id}
            taskId={session.taskId}
            browserId={session.browserId}
            onReopen={(next) => {
              setSession(next);
              cache.setQueryData(key, next);
              sessionStorage.setItem(key.join(":"), JSON.stringify(next));
            }}
            onDone={() => {
              setOpen(false);
              void cache.invalidateQueries({ queryKey: ["company", company.id] });
            }}
          />
        </>
      ) : (
        <div className="flex gap-2">
          {ask.sameLogin && (
            <Button variant="outline" disabled={saved.isPending} onClick={() => saved.mutate({ id: ask.id, identityId: ask.sameLogin!.identityId })}>
              Use {ask.sameLogin.name}
            </Button>
          )}
          {ask.origins.length || session ? (
            <Button
              disabled={start.isPending}
              onClick={() => {
                if (session) {
                  setOpen(true);
                  return;
                }
                start.mutate(
                  { id: ask.id },
                  {
                    onSuccess: remember,
                  },
                );
              }}
            >
              {session ? t("resumeBrowser") : t("openBuiltInBrowser")}
            </Button>
          ) : (
            <Link href={`/c/${company.slug}/connectors`}>{t("connectAccount")}</Link>
          )}
          <Button variant="outline" disabled={decline.isPending} onClick={() => decline.mutate(ask.id)}>
            {t("decline")}
          </Button>
        </div>
      )}
    </section>
  );
}

export function RequestDiscussion({ taskId }: { taskId: string }) {
  const t = useTranslations("mailbox");
  const company = useCompany();
  const thread = useThread(company.id, taskId, { refetchInterval: 5000 });
  return (
    <details>
      <summary>{t("discussion")}</summary>
      {thread.data?.items.map((item) =>
        item.type === "comment" && item.comment.sourceTrust?.state !== "quarantined" ? (
          <section key={item.comment.id} className="my-3">
            <strong>{item.comment.author?.kind === "user" ? t("theBoss") : "Team"}</strong>
            <p className="whitespace-pre-wrap">{item.comment.body}</p>
          </section>
        ) : null,
      )}
      <CommentComposer companyId={company.id} taskId={taskId} />
    </details>
  );
}
export function MailConnection({ taskId }: { taskId: string }) {
  const company = useCompany(),
    task = useTask(company.id, taskId);
  const [browser, setBrowser] = useState<BrowserSignIn | null>(null);
  if (browser)
    return (
      <TaskBrowserPanel
        companyId={company.id}
        taskId={browser.taskId}
        browserId={browser.browserId}
        onReopen={setBrowser}
        onDone={() => setBrowser(null)}
      />
    );
  return task.data?.setupSlotKey ? <ConnectPanel companyId={company.id} slug={company.slug} task={task.data} onBrowser={setBrowser} /> : null;
}
function Question({ decision: d, sender }: { sender: string; decision: Extract<InboxDecision, { kind: "question" }> }) {
  const company = useCompany();
  const setup = d.interaction.payload.setup === true;
  const task = useTask(company.id, d.task.id);
  return (
    <>
      <InteractionCard
        sender={sender}
        companyId={company.id}
        interaction={d.interaction}
        reviewHref={reviewHref(company.slug, d.task.identifier, d.interaction.id)}
        hideAccept={setup && (!task.data || !!task.data.setupSlotKey)}
      />
      {setup && task.data?.setupSlotKey && <MailConnection taskId={task.data.id} />}
      <RequestDiscussion taskId={d.task.id} />
      <Link href={`/c/${company.slug}/tasks/${d.task.identifier}`}>View source task · {d.task.identifier}</Link>
    </>
  );
}
export function MailDecision({ row }: { row: MailboxRow }) {
  const t = useTranslations("mailbox");
  const company = useCompany();
  const accept = useAcceptRule(company.id),
    drop = useRemoveRule(company.id);
  const client = useQueryClient();
  const [value, setValue] = useState("");
  const decide = useMutation({
    mutationFn: ({ path, body, credential }: { path: string; body: unknown; credential?: boolean }) =>
      apiFetch("/companies/" + company.id + "/" + path, { method: "POST", body: credential ? { value } : body }),
    onSuccess: () => {
      setValue("");
      void client.invalidateQueries({ queryKey: ["company", company.id] });
    },
  });
  const src = row.source;
  if (src.kind === "login") return <SavedLogin source={src} />;
  if (src.kind === "rule")
    return (
      <>
        <p>{src.rule.reason}</p>
        {src.rule.offers.length ? (
          <TrustOffer rule={src.rule} requestId={null} />
        ) : (
          <div className="flex gap-2">
            <Button disabled={accept.isPending || drop.isPending} onClick={() => accept.mutate(src.rule.id)}>
              {t("adoptRule")}
            </Button>
            <Button variant="outline" disabled={accept.isPending || drop.isPending} onClick={() => drop.mutate(src.rule.id)}>
              {t("decline")}
            </Button>
          </div>
        )}
      </>
    );
  if (src.kind === "task")
    return (
      <>
        <p>{src.item.task.description}</p>
        <Link href={`/c/${company.slug}/tasks/${src.item.task.identifier}`}>{t("openAssignedWork")}</Link>
      </>
    );
  const d = src.decision;
  if (row.access) return <BrowserRequest ask={row.access} />;
  if (d.kind === "question") return <Question decision={d} sender={row.sender || "Team"} />;
  if (d.kind === "budget_incident") return <BudgetIncidentCard companyId={company.id} incident={d.incident} />;
  if (d.kind === "secret_proposal")
    return (
      <>
        <p>{d.proposal.justification}</p>
        <p>
          {d.proposal.key} · {d.proposal.targetConnectionName}
        </p>
        {d.proposal.kind === "secret" && (
          <label>
            {t("credentialValue")}
            <Input type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
        )}
        <div className="flex gap-2">
          <Button
            disabled={decide.isPending || (d.proposal.kind === "secret" && !value)}
            onClick={() => decide.mutate({ path: `secret-proposals/${d.proposal.id}/approve`, body: {}, credential: d.proposal.kind === "secret" })}
          >
            {t("approve")}
          </Button>
          <Button
            variant="outline"
            disabled={decide.isPending}
            onClick={() => decide.mutate({ path: `secret-proposals/${d.proposal.id}/reject`, body: {} })}
          >
            {t("decline")}
          </Button>
        </div>
        {decide.isError && <p role="alert">{t("couldnTSaveTheDecisionTryAgain")}</p>}
      </>
    );
  if (d.kind === "promotion")
    return (
      <>
        <p>{d.promotion.title}</p>
        {d.task && <Link href={`/c/${company.slug}/tasks/${d.task.identifier}`}>{t("readSource")}</Link>}
        <div className="flex gap-2">
          {(["publish", "keep_hidden"] as const).map((action) => (
            <Button
              key={action}
              disabled={decide.isPending}
              onClick={() => decide.mutate({ path: `promotions/${d.promotion.id}/decide`, body: { kind: d.promotion.kind, action } })}
            >
              {action === "publish" ? t("publish") : t("keepHidden")}
            </Button>
          ))}
        </div>
        {decide.error && <p role="alert">{decide.error.message}</p>}
      </>
    );
  return null;
}
