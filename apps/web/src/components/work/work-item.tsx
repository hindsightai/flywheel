"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { Case, CaseAsk } from "@hindsight-os/shared";
import { Check } from "lucide-react";
import { Button, Card, CardContent, Textarea } from "@hindsight-os/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { useAnswerCase } from "@/lib/api/cases";
import { useCompany } from "@/components/company-context";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { askKind } from "@/lib/work-item";
import { ConnectWorkItem } from "@/components/work/connect-work-item";

/**
 * A work item that asks a person something.
 *
 * UX spec 5.6 and 5.7. Setup is work items in the ordinary queue, so this is the screen behind one of them,
 * and the generic case page is what a work item that asks nobody still gets.
 *
 * Two verbs and no more. A `decide` is answered in the person's own words, with the ways to get help below it.
 * A `do` is a job no agent can take, and the only thing the product can do is say what it is and take the
 * confirmation. A `do` that names a page leads with the browser this product opens.
 */
export function WorkItem({ work, ask }: { work: Case; ask: CaseAsk }) {
  const t = useTranslations("workItem");
  const organization = useCompany();
  const router = useRouter();
  const answer = useAnswerCase(organization.id);
  const [note, setNote] = useState("");

  const done = () => router.push(`/c/${organization.slug}/waiting`);
  const send: Send = (body) => answer.mutate({ caseId: work.id, body }, { onSuccess: done });
  const kind = askKind(ask);

  return (
    // `day-zero.html#connect` is two columns. The one-column reading width is for the other two kinds.
    <PageContainer className={kind === "connect" ? "max-w-[1120px] xl:max-w-[1120px] 2xl:max-w-[1120px]" : "max-w-[760px] xl:max-w-[760px] 2xl:max-w-[760px]"}>
      {/* The sticky breadcrumb bar. It pulls itself out of the container's padding, so nothing may wrap it. */}
      <PageHeader title={work.title} />

      {/*
       * The title, as the mocks draw it: the kind in small caps, then the question or the account in full size.
       *
       * `PageHeader` is a 48px breadcrumb, not a title. Leaving it to carry the name gave both work item
       * screens a page whose only heading was eleven-pixel caps.
       */}
      <header className="flex flex-col gap-2">
        {kind ? (
          <span data-testid="ask-kind" className="w-fit rounded-md bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            {t(`kind.${kind}`)}
          </span>
        ) : null}
        <h2 className="text-[26px] font-semibold leading-tight text-foreground text-balance">{work.title}</h2>
        {work.description ? <p className="max-w-[62ch] text-[13px] text-muted-foreground">{work.description}</p> : null}
      </header>
      {/* Done. The work item keeps its ask, so the screen says what was asked and what came back. */}
      {work.status === "resolved" ? (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-3 p-[21px]">
            <Check className="size-4 shrink-0 text-success" aria-hidden />
            <span className="min-w-0 flex-1 text-[14px] text-foreground">{work.resolution || t("doneNoNote")}</span>
            <Button asChild variant="outline" size="sm">
              <Link href={`/c/${organization.slug}/waiting`}>{t("backToQueue")}</Link>
            </Button>
          </CardContent>
        </Card>
      ) : ask.verb === "decide" ? (
        <Decide ask={ask} note={note} setNote={setNote} send={send} pending={answer.isPending} t={t} />
      ) : kind === "connect" ? (
        <ConnectWorkItem work={work} ask={ask} />
      ) : (
        <Do ask={ask} note={note} setNote={setNote} send={send} pending={answer.isPending} t={t} />
      )}
    </PageContainer>
  );
}

export type Send = (body: { optionKey?: string; confirmed?: boolean; declined?: boolean; note?: string }) => void;
export type T = ReturnType<typeof useTranslations<"workItem">>;

/** The question, a text box and a send button. The options below it are the help, not the answer. */
function Decide({ ask, note, setNote, send, pending, t }: { ask: Extract<CaseAsk, { verb: "decide" }>; note: string; setNote: (v: string) => void; send: Send; pending: boolean; t: T }) {
  return (
    <>
      <Card>
        <CardContent className="flex flex-col gap-3 p-[21px]">
          <label htmlFor="work-item-answer" className="text-[13px] font-medium text-foreground">
            {t("yourAnswer")}
          </label>
          <Textarea id="work-item-answer" value={note} onChange={(event) => setNote(event.target.value)} rows={4} placeholder={t("answerPlaceholder")} />
          <div className="flex justify-end">
            <Button variant="gradient" disabled={note.trim().length === 0 || pending} onClick={() => send({ note: note.trim() })}>
              {pending ? t("sending") : t("send")}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* The team has researched nothing and guessed nothing. These are the ways to be helped, if the person wants one. */}
      <section className="flex flex-col gap-2">
        <h2 className="text-[13px] font-semibold text-foreground">{t("notSure")}</h2>
        <p className="text-[12px] text-muted-foreground">{t("nothingResearched")}</p>
        <ul className="flex flex-col gap-2">
          {ask.options.map((option) => (
            <li key={option.key}>
              <button
                type="button"
                disabled={pending}
                onClick={() => send({ optionKey: option.key, ...(note.trim() ? { note: note.trim() } : {}) })}
                className="w-full rounded-lg border border-border bg-card p-4 text-left transition-colors hover:border-foreground/30 disabled:opacity-60"
              >
                <div className="text-[13px] font-medium text-foreground">{option.label}</div>
                {option.detail ? <p className="mt-1 text-[12px] text-muted-foreground">{option.detail}</p> : null}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

/**
 * A job no agent can take.
 *
 * When the instruction names a page, the browser this product opens is the way in, and the screen says plainly
 * that the password goes to the site and never to us.
 */
function Do({ ask, note, setNote, send, pending, t }: { ask: Extract<CaseAsk, { verb: "do" }>; note: string; setNote: (v: string) => void; send: Send; pending: boolean; t: T }) {
  return (
    <>
      <Card>
        <CardContent className="flex flex-col gap-4 p-[21px]">
          <p className="text-[14px] text-foreground">{ask.instruction}</p>
          <Textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} placeholder={t("notePlaceholder")} aria-label={t("notePlaceholder")} />
          <div className="flex justify-end">
            <Button variant="gradient" disabled={pending} onClick={() => send({ confirmed: true, ...(note.trim() ? { note: note.trim() } : {}) })}>
              {pending ? t("sending") : ask.confirmLabel}
            </Button>
          </div>
        </CardContent>
      </Card>
      <Decline send={send} pending={pending} t={t} />
    </>
  );
}

/** The person will not do it. The team carries on and says what it could not do. */
export function Decline({ send, pending, t }: { send: Send; pending: boolean; t: T }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState("");
  if (!open) {
    return (
      <Button variant="ghost" className="w-fit text-muted-foreground" onClick={() => setOpen(true)}>
        {t("carryOnWithoutIt")}
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4">
      <p className="text-[13px] text-foreground">{t("carryOnDetail")}</p>
      <label htmlFor="work-item-decline" className="text-[12px] text-muted-foreground">
        {t("whyOptional")}
      </label>
      <Textarea id="work-item-decline" rows={2} value={why} onChange={(event) => setWhy(event.target.value)} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => setOpen(false)}>
          {t("keepIt")}
        </Button>
        <Button variant="default" disabled={pending} onClick={() => send({ declined: true, ...(why.trim() ? { note: why.trim() } : {}) })}>
          {t("skipIt")}
        </Button>
      </div>
    </div>
  );
}

