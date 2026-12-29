"use client";
import { ClaudeSignIn } from "@/components/harness/claude-sign-in";
import { ApiKeyForm } from "@/components/harness/api-key-form";
import { useTranslations } from "next-intl";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  heldRequestFacts,
  heldRequestTitle,
  BrowserSignIn,
  type InboxDecision,
  type MailboxRow,
  type AccessRequest,
} from "@hindsightai/shared";
import { Button, Dialog, DialogContent, DialogTitle, Input } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { useCompany } from "@/components/company-context";
import { InteractionCard } from "@/components/tasks/interaction-card";
import { TaskBrowserPanel } from "@/components/tasks/task-browser-panel";
import { CommentComposer } from "@/components/tasks/comment-composer";
import { BudgetIncidentCard } from "@/components/budgets/budget-incident-card";
import { TrustOffer } from "@/components/teams/stop-asking";
import { useAcceptRule, useRemoveRule } from "@/lib/api/rules";
import { useSignInForAccessRequest } from "@/lib/api/access-requests";
import { apiFetch } from "@/lib/api/client";
import { reviewHref } from "@/components/nav-items";
import { useSignInBrowserIdentity } from "@/lib/api/browser-identities";
import { useTask, useThread } from "@/lib/api/tasks";
import { AccessRequestControls } from "@/components/connectors/access-requests-list";
import { ConnectPanel } from "@/components/tasks/connect-panel";

export function rowTitle(row: MailboxRow) {
  const src = row.source;
  if (src.kind === "harness") {
    const provider = src.provider === "claude_local" ? "Claude Code" : "Codex";
    return src.action === "key" ? `Replace the ${provider} API key` : `Sign in again to ${provider}`;
  }
  if (src.kind === "publication") return `Ready to publish · ${src.title}`;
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
function InboxBrowserDialog({ children, open, onClose, panel }: {
  children: ReactNode;
  open: boolean;
  onClose: () => void;
  panel: ComponentProps<typeof TaskBrowserPanel> | null;
}) {
  const t = useTranslations("browsers");
  const controls = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={open && !!panel} onOpenChange={(next) => { if (!next) onClose(); }}>
      <div ref={controls}>{children}</div>
      <DialogContent aria-describedby={undefined}
        className="flex h-dvh max-h-dvh w-screen max-w-none flex-col gap-3 overflow-hidden rounded-none p-3 sm:h-[96dvh] sm:w-[96vw] sm:rounded-lg sm:p-4"
        onOpenAutoFocus={() => { launcher.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const previous = launcher.current;
          const target = previous && controls.current?.contains(previous) ? previous : controls.current?.querySelector<HTMLElement>("button:not(:disabled)");
          target?.focus();
        }}>
        <DialogTitle className="shrink-0 pr-10">{t("viewTitle")}</DialogTitle>
        <div className="flex min-h-0 flex-1 flex-col overflow-auto">
          {panel && <TaskBrowserPanel {...panel} expanded />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
function SavedLogin({ source }: { source: Extract<MailboxRow["source"], { kind: "login" }> }) {
  const t = useTranslations("mailbox");
  const company = useCompany(),
    cache = useQueryClient();
  const start = useSignInBrowserIdentity(company.id, source.connectionId, source.taskId);
  const key = ["company", company.id, "mail-login", source.identityId];
  const [session, setSession] = useState(() => cache.getQueryData<BrowserSignIn>(key) ?? readBrowser(key.join(":")));
  const [open, setOpen] = useState(false);
  return (
    <InboxBrowserDialog open={open} onClose={() => setOpen(false)} panel={session ? {
      companyId: company.id, taskId: session.taskId, browserId: session.browserId,
      onReopen: (next) => {
        setSession(next);
        cache.setQueryData(key, next);
        sessionStorage.setItem(key.join(":"), JSON.stringify(next));
      },
      onDone: () => {
        setOpen(false);
        void cache.invalidateQueries({ queryKey: ["company", company.id] });
      },
    } : null}>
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
    </InboxBrowserDialog>
  );
}
export function BrowserRequest({ ask, returnTo }: { ask: AccessRequest; returnTo?: string }) {
  return <BrowserRequestTurn key={`${ask.id}:${ask.expectedAttemptId ?? "legacy"}`} ask={ask} returnTo={returnTo} />;
}

function BrowserRequestTurn({ ask, returnTo }: { ask: AccessRequest; returnTo?: string | undefined }) {
  const company = useCompany();
  const start = useSignInForAccessRequest(company.id);
  const cache = useQueryClient();
  const key = ["company", company.id, "mail-browser", ask.id, ask.expectedAttemptId ?? "legacy"];
  const [session, setSession] = useState(() => cache.getQueryData<BrowserSignIn>(key) ?? readBrowser(key.join(":")));
  const [browserUrl, setBrowserUrl] = useState<string>();
  const [open, setOpen] = useState(false);
  const remember = (next: BrowserSignIn, url?: string) => {
    sessionStorage.setItem(key.join(":"), JSON.stringify(next));
    cache.setQueryData(key, next);
    setBrowserUrl(url);
    setSession(next);
    setOpen(true);
  };
  return (
    <section className="grid gap-3">
      {!ask.requestThreadId && <p>{ask.purpose}</p>}
      <InboxBrowserDialog open={open && !ask.verifying} onClose={() => setOpen(false)} panel={session ? {
        companyId: company.id, taskId: session.taskId, browserId: session.browserId,
        onReopen: (next) => remember(next, browserUrl),
        ...(ask.target ? { restartSignIn: () => start.mutate({
          id: ask.id, expectedAttemptId: ask.expectedAttemptId, ...(browserUrl ? { url: browserUrl } : {}),
        }, { onSuccess: (next) => remember(next, browserUrl) }) } : {}),
        onDone: () => {
          setOpen(false);
          void cache.invalidateQueries({ queryKey: ["company", company.id] });
        },
      } : null}>
        <AccessRequestControls
          companyId={company.id}
          slug={company.slug}
          request={ask}
          onBrowser={remember}
          onResume={session ? () => {
            if (!ask.target) {
              setOpen(true);
              return;
            }
            start.mutate({ id: ask.id, expectedAttemptId: ask.expectedAttemptId, ...(browserUrl ? { url: browserUrl } : {}) },
              { onSuccess: (next) => remember(next, browserUrl) });
          } : undefined}
          returnTo={returnTo ?? `/c/${company.slug}/inbox?view=browser&item=access_request:${ask.id}`}
        />
      </InboxBrowserDialog>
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
export function MailConnection({ taskId, hideSkip = false }: { taskId: string; hideSkip?: boolean }) {
  const company = useCompany(),
    task = useTask(company.id, taskId);
  const [browser, setBrowser] = useState<BrowserSignIn | null>(null);
  const [browserUrl, setBrowserUrl] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <InboxBrowserDialog open={open} onClose={() => setOpen(false)} panel={browser ? {
      companyId: company.id, taskId: browser.taskId, browserId: browser.browserId,
      onReopen: setBrowser, onDone: () => { setOpen(false); setBrowser(null); },
    } : null}>
      {task.data?.setupSlotKey && <ConnectPanel companyId={company.id} slug={company.slug} task={task.data} hideSkip={hideSkip}
        resume={browser ? { url: browserUrl, open: () => setOpen(true) } : undefined}
        onBrowser={(session, url) => { setBrowser(session); setBrowserUrl(url); setOpen(true); }} />}
    </InboxBrowserDialog>
  );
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
      {setup && task.data?.setupSlotKey && <MailConnection taskId={task.data.id} hideSkip={d.interaction.kind === "confirmation"} />}
      <RequestDiscussion taskId={d.task.id} />
      <Link href={`/c/${company.slug}/tasks/${d.task.identifier}`}>View source task · {d.task.identifier}</Link>
    </>
  );
}
function HarnessRequest({ source }: { source: Extract<MailboxRow["source"], { kind: "harness" }> }) {
  const company = useCompany();
  const t = useTranslations("mailbox");
  const [saved, setSaved] = useState(false);
  const claude = source.provider === "claude_local";
  return <div className="space-y-4">
    <p>{t("waitingForHarness", { count: source.taskCount })} {t("harnessRecovery")}</p>
    {saved ? <><p role="status">{t("checkingHarness")}</p><Button variant="outline" onClick={() => setSaved(false)}>{t("retryHarness")}</Button></> : source.action === "key" ?
      <ApiKeyForm companyId={company.id} envKey={claude ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"} harnessMissing={false} onSaved={() => setSaved(true)} />
      : claude ? <ClaudeSignIn companyId={company.id} onSignedIn={() => setSaved(true)} />
      : <p>{t("codexReconnect")} <code>codex login --device-auth</code></p>}
  </div>;
}

export function MailDecision({ row, inThread = false }: { row: MailboxRow; inThread?: boolean }) {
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
  if (src.kind === "harness") return <HarnessRequest key={row.key} source={src} />;
  if (src.kind === "publication") return <div className="space-y-3">
    <p>{t("manualPublication")}</p>
    <Link className="text-primary underline" href={`/c/${company.slug}/work/${src.workProductId}${src.revisionId ? "?revision=" + src.revisionId : ""}`}>{t("openApprovedWork")}</Link>
  </div>;
  if (src.kind === "login") return <SavedLogin source={src} />;
  if (src.kind === "rule")
    return (
      <>
        {!inThread && <p>{src.rule.reason}</p>}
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
        {!inThread && <p>{src.item.task.description}</p>}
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
        {!inThread && <p>{d.proposal.justification}</p>}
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
        {!inThread && <p>{d.promotion.title}</p>}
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
