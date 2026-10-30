"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Monitor } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { connectorIdentity, type AccessRequest, type Case, type CaseAsk } from "@hindsight-os/shared";
import { Button, cn } from "@hindsight-os/ui";
import { useRouter } from "@/i18n/navigation";
import { useAccessRequests, useSignInForAccessRequest } from "@/lib/api/access-requests";
import { useSaveBrowserLogin } from "@/lib/api/browser-identities";
import { useBrowserPage } from "@/lib/api/browsers";
import { useAnswerCase } from "@/lib/api/cases";
import { useConnectorDefinitions } from "@/lib/api/connectors";
import { useCompany } from "@/components/company-context";
import { TaskBrowserPanel } from "@/components/tasks/task-browser-panel";
import { Decline, type Send } from "@/components/work/work-item";

/**
 * Connect an account.
 *
 * `specs/mocks/day-zero.html#connect` draws this screen: the CONNECT badge and the title, then two columns. The
 * left one leads with the built-in browser, offers the providers under it, and the right one says what the
 * sign-in unblocks, what it cannot reach, and what happens if the person stops it.
 *
 * The browser opens on this screen. It used to send the person to a different task, where the only way to say
 * "I signed in" was a button behind a sheet nobody opens. Now the live view is here, the page is read every few
 * seconds, and the product sees the sign-in land by itself.
 */
export function ConnectWorkItem({ work, ask }: { work: Case; ask: Extract<CaseAsk, { verb: "do" }> }) {
  const t = useTranslations("workItem");
  const organization = useCompany();
  const router = useRouter();
  const requests = useAccessRequests(organization.id);
  const signIn = useSignInForAccessRequest(organization.id);
  // The decline goes through the same answer route as a confirmation. The queue is where the person lands after it.
  const answer = useAnswerCase(organization.id);
  const send: Send = (body) => answer.mutate({ caseId: work.id, body }, { onSuccess: () => router.push(`/c/${organization.slug}/waiting`) });
  // P2.5 links the ask to this work item, so the button needs no id from the screen.
  const request: AccessRequest | null = requests.data?.items.find((item) => item.caseId === work.id && item.status === "pending") ?? null;
  const alternatives = useConnectorDefinitions(organization.id, request ? [request.account] : []);
  const [open, setOpen] = useState<{ taskId: string; browserId: string; identityId: string } | null>(null);

  const entry = request ? alternatives.get(connectorIdentity(request.account)) : undefined;
  /*
   * The account's name, held once it is known.
   *
   * The ask goes the moment the login is kept, and the name goes with it. Reading it straight off the ask left
   * the finished screen saying "It reaches and nothing else", with the hole where the name had been.
   */
  const named = useRef("");
  if (entry?.name || request?.account) named.current = entry?.name ?? request?.account ?? "";
  const account = named.current;
  const start = () => {
    if (!request) return;
    signIn.mutate({ id: request.id }, { onSuccess: (where) => setOpen({ taskId: where.taskId, browserId: where.browserId, identityId: where.identityId }) });
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="flex min-w-0 flex-col gap-5">
        {/* The way in, while there is still something to connect. A kept login replaces it with the state below. */}
        {request || !open ? (
          <section className="rounded-xl border border-primary/30 bg-primary/[0.07] p-[18px]">
            <h2 className="text-[14.5px] font-semibold text-foreground">{t("browserPath")}</h2>
            <p className="mt-[7px] text-[12.5px] leading-[1.5] text-foreground/80">{t("browserPathDetail", { account })}</p>
            {open ? null : (
              <>
                <Button variant="gradient" className="mt-3.5 rounded-full px-5" disabled={!request || signIn.isPending} onClick={start}>
                  <Monitor aria-hidden />
                  {signIn.isPending ? t("opening") : t("openAndSignIn", { account })}
                </Button>
                {/* An ask the solution never raised, or one already answered. Say so rather than offering a dead button. */}
                {!request && !requests.isPending ? <p className="mt-3 text-[12px] text-muted-foreground">{t("noRequest")}</p> : null}
              </>
            )}
          </section>
        ) : null}

        {open ? <LiveSignIn companyId={organization.id} taskId={open.taskId} browserId={open.browserId} identityId={open.identityId} account={account} t={t} /> : null}

        {/* The providers, from the catalogue. Nothing is listed where the catalogue holds no method for this account. */}
        {entry && entry.methods.length > 0 ? (
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[17px] font-semibold text-foreground">{t("orProvider")}</h2>
              <span className="text-[12px] text-muted-foreground">{t("orProviderKicker")}</span>
            </div>
            <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              {entry.methods.map((method) => (
                <li key={method.key} className="rounded-lg border border-border bg-card p-[13px] shadow-sm">
                  <div className="text-[13px] font-semibold text-foreground">{method.label}</div>
                  {method.whenToUse ? <p className="mt-[3px] text-[11.5px] leading-[1.4] text-muted-foreground">{method.whenToUse}</p> : null}
                  <span className="mt-2 block text-[9.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{t(`auth.${method.auth}`)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* The person who does not use this account can still finish setup. A kept login leaves nothing to decline. */}
        {request || !open ? <Decline send={send} pending={answer.isPending} t={t} /> : null}
      </div>

      <div className="flex flex-col gap-3">
        <Pane title={t("whatItReaches")}>
          <p className="text-[12.5px] leading-[1.5] text-muted-foreground">{request?.purpose || ask.instruction}</p>
        </Pane>
        <Pane title={t("cannotReach")}>
          <p className="text-[12.5px] leading-[1.5] text-muted-foreground">{t("cannotReachDetail", { account })}</p>
        </Pane>
        <Pane title={t("ifYouStop")}>
          <p className="text-[12.5px] leading-[1.5] text-muted-foreground">{t("ifYouStopDetail")}</p>
        </Pane>
      </div>
    </div>
  );
}

function Pane({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4">
      <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">{title}</h3>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

/** How long the page has to read as signed in before the login is kept, so an account chooser is not mistaken for a session. */
const HOLD_READINGS = 2;

/**
 * The browser, on this screen, with the sign-in watched.
 *
 * `GET .../page` answers with the same reading the saved-login check makes. Two readings in a row that say
 * signed in are enough to keep the login: one is not, because a chooser page on the way in reads the same as a
 * session. Saving tells the server, which answers the ask and closes this work item.
 */
function LiveSignIn({
  companyId,
  taskId,
  browserId,
  identityId,
  account,
  t,
}: {
  companyId: string;
  taskId: string;
  browserId: string;
  /** The saved login the sign-in opened. The state goes back into this one, not a new one the person must name. */
  identityId: string;
  account: string;
  t: ReturnType<typeof useTranslations<"workItem">>;
}) {
  const page = useBrowserPage(companyId, taskId, browserId);
  const save = useSaveBrowserLogin(companyId, taskId);
  const [held, setHeld] = useState(0);
  /*
   * The automatic attempt runs once and is never re-armed.
   *
   * A save that fails used to clear this, so the next reading tried again, and a save that kept failing tried
   * on every reading for as long as the screen was open. One attempt, then the button is the way.
   */
  const autoTried = useRef(false);
  const signedIn = page.data?.signedIn === true;

  const keep = () => {
    if (save.isPending || save.isSuccess) return;
    save.mutate({ browserId, body: { identityId } }, { onSuccess: (identity) => toast.success(t("kept", { name: identity.name })) });
  };

  /*
   * Watch the sign-in land. The count resets whenever the page stops reading as signed in, so a chooser that
   * flickers past does not add up to a session over several minutes.
   *
   * `dataUpdatedAt` is the clock here, not `data`. Two readings that agree are the same object: the query
   * shares it structurally, so an effect that watched `data` saw one reading and then nothing.
   */
  useEffect(() => {
    if (page.dataUpdatedAt === 0) return;
    setHeld((n) => (page.data?.signedIn ? n + 1 : 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one count per reading, not per object
  }, [page.dataUpdatedAt]);
  useEffect(() => {
    if (held < HOLD_READINGS || autoTried.current) return;
    autoTried.current = true;
    keep();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fires once, on the reading that settles it
  }, [held]);

  const state = save.isSuccess ? "kept" : signedIn ? "signedIn" : "waiting";

  return (
    <section className="flex flex-col gap-3">
      <div
        data-testid="sign-in-state"
        data-state={state}
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4",
          state === "kept" ? "border-success/40 bg-success/10" : state === "signedIn" ? "border-primary/40 bg-primary/10" : "border-border bg-card",
        )}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-foreground">
            {state === "kept" ? <Check className="size-4 text-success" aria-hidden /> : null}
            {t(`signInState.${state}`, { account })}
          </div>
          {/* A save that failed says so here, with the button still offered. Silence would read as "not signed in yet". */}
          {save.isError ? (
            <p className="mt-0.5 text-[12px] text-danger">{t("keepFailed")}</p>
          ) : (
            <p className="mt-0.5 text-[12px] text-muted-foreground">{state === "kept" ? t("keptDetail") : (page.data?.signedInDetail ?? "") || t("signInStateWaitingDetail")}</p>
          )}
        </div>
        {state === "kept" ? null : (
          <Button variant={signedIn ? "gradient" : "outline"} disabled={save.isPending} onClick={keep}>
            {save.isPending ? t("keeping") : t("keepTheLogin")}
          </Button>
        )}
      </div>

      <TaskBrowserPanel companyId={companyId} taskId={taskId} browserId={browserId} />
    </section>
  );
}
