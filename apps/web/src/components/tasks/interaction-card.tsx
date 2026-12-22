"use client";

import { displayedApprovalAttempt } from "@/lib/approval-act";

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { SavedInboxMessage, ApprovePayload, CheckboxPayload, ConfirmationPayload, ItemVerdictsPayload, QuestionsPayload, SuggestedTasksPayload, TAKES_A_CHANGE, detailBeforeRule, heldActOf, ruleTextOf, type ActKind, type Rule, type TaskInteraction } from "@hindsightai/shared";
import { apiFetch } from "@/lib/api/client";
import { Badge, Button, cn, Checkbox, Label, RadioGroup, RadioGroupItem, Textarea } from "@hindsightai/ui";
import { Link } from "@/i18n/navigation";
import { useAcceptInteraction, useRejectInteraction, useRequestChange, useRespondToInteraction, useSubmitVerdicts } from "@/lib/api/interactions";
import { useCan } from "@/lib/api/me";
import { useCreateRule } from "@/lib/api/rules";
import { Disclosure } from "@/components/disclosure";
import { AskOnce } from "@/components/teams/ask-once";
import { useCompanyMaybe } from "@/components/company-context";
import { reviewHref as deliverableReviewHref } from "@/components/nav-items";
import { Markdown } from "@/components/markdown";
import { AnswerOutcomeBlock } from "@/components/tasks/answer-outcome";
import { RequestSubject } from "@/components/tasks/request-subject";
import { NorthStarRequest, northStarAskOf } from "@/components/tasks/north-star-proposal";
import { ActAnswers, HeldRequestBody, RuleSection, isYours, stillHolds, useHoldingRule, useRequestWords, useToolCallAnswers } from "@/components/tasks/held-request";
import { ApprovalChain } from "@/components/teams/approval-chain";
import { StopAskingConfirm, TrustOffer, stoppedAskingKey, type OfferedRule } from "@/components/teams/stop-asking";
import { BlockedRequest } from "@/components/tasks/blocked-request";
import { RequestFile, RequestFiles } from "@/components/tasks/request-files";

type Verdict = "approve" | "reject" | "defer";

/** The card's frame: the question once, at the top, and whatever answers it underneath. */
function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <article aria-label={title} className="flex flex-col gap-3 rounded-lg border border-border bg-card p-[21px]">
      <h3 className="text-[13px] font-semibold leading-[19px] text-foreground">{title}</h3>
      {children}
    </article>
  );
}

/**
 * The buttons of a form. They stay at the foot of the scroll area while a long form passes under them, so a person
 * who reads the top of a long plan can still reach the decision. The negative margins take the card's padding.
 */
export function Actions({ children, className, inline }: { children: React.ReactNode; className?: string; inline?: boolean }) {
  return <div data-testid="form-actions" className={cn("flex flex-wrap gap-2", inline ? "" : "sticky bottom-0 z-10 -mx-[21px] -mb-[21px] justify-end rounded-b-lg border-t border-border bg-card px-[21px] py-3", className)}>{children}</div>;
}

/**
 * True when the title only repeats the prompt. The server cuts a long prompt to make the title, so a title can be
 * the prompt's first 200 characters and an ellipsis.
 */
function repeats(title: string, prompt: string): boolean {
  const head = title.trim().replace(/(\u2026|\.\.\.)$/u, "").trim();
  return head !== "" && prompt.trim().startsWith(head);
}

/**
 * Text an agent or a person wrote, as Markdown, with its paragraphs and lists. A task identifier in it links to the
 * task, as in a comment.
 */
function Written({ text, className }: { text: string; className?: string | undefined }) {
  const slug = useCompanyMaybe()?.slug;
  return (
    <Markdown slug={slug} className={className}>
      {text}
    </Markdown>
  );
}

/** Agents often send the same words as the title and the prompt; the operator should read them once. */
function Prompt({ title, prompt }: { title: string; prompt: string }) {
  if (repeats(title, prompt)) return null;
  return <Written text={prompt} />;
}

/** A question longer than this, or one with a line break, is too long to name its group of choices. */
const NAME_LIMIT = 200;
const isOneLine = (text: string): boolean => !text.trim().includes("\n");
const isShort = (text: string): boolean => isOneLine(text) && text.trim().length <= NAME_LIMIT;

/** The first line of a long question, without its Markdown marks, cut to fit a name. */
function firstLine(text: string): string {
  const line = (text.trim().split("\n")[0] ?? "").replace(/\*\*|__|`/g, "").replace(/^(#{1,6}|>|[-*+]|\d+[.)])\s+/, "").trim();
  return line.length > 120 ? `${line.slice(0, 119).trimEnd()}…` : line;
}

/**
 * One pending interaction as a form: exactly one question and one or two buttons, by kind. There is no Dismiss and
 * no Cancel on any of them — the operator answers, or the asking agent withdraws (Decisions).
 *
 * A request that is not pending draws what was answered. The thread is that record. The live form lives once, at the
 * end of the thread, so there is a single answer surface for any one question.
 *
 * `reviewHref` is where a deliverable task opens for review. An `approve` request that sends a deliverable out links
 * there, so the person sees the deliverable before they approve it.
 */
export function InteractionCard({
  interaction,
  companyId,
  reviewHref = null,
  sender,
  hideAccept = false,
  slug = null,
  pageTitle = null,
  threadMode,
  hideDocumentSubject,
}: {
  interaction: TaskInteraction;
  companyId: string;
  sender?: string | undefined;
  reviewHref?: string | null | undefined;
  /** A connect task draws "I connected it" beside the browser way, so the card draws no accept. The decline stays. */
  hideAccept?: boolean | undefined;
  /** The team's slug. An answered setup request with a slug says what the answer did, with links. */
  slug?: string | null | undefined;
  /** The title of the page the card is on. The card of a north star reads it. */
  pageTitle?: string | null | undefined;
  threadMode?: "details" | "native" | undefined;
  hideDocumentSubject?: boolean | undefined;
}) {
  if (interaction.status !== "pending") return <ResolvedCard interaction={interaction} companyId={companyId} slug={slug} />;
  switch (interaction.kind) {
    case "approve": {
      const northStar = northStarAskOf(interaction);
      return northStar ? <NorthStarRequest interaction={interaction} companyId={companyId} ask={northStar} pageTitle={pageTitle} detailsOnly={!!threadMode} /> : <ApproveForm hideDocumentSubject={hideDocumentSubject} sender={sender} interaction={interaction} companyId={companyId} reviewHref={reviewHref} threadMode={threadMode} />;
    }
    case "questions":
      return <QuestionsForm interaction={interaction} companyId={companyId} />;
    case "confirmation":
      return <ConfirmationForm interaction={interaction} companyId={companyId} hideAccept={hideAccept} />;
    case "checkbox_confirmation":
      return <CheckboxForm interaction={interaction} companyId={companyId} />;
    case "item_verdicts":
      return <VerdictsForm interaction={interaction} companyId={companyId} />;
    case "suggested_tasks":
      return <SuggestedTasksForm interaction={interaction} companyId={companyId} />;
  }
}

/**
 * UX spec section 5.4: an `approve` request. The person approves it, or asks for a change with a note.
 *
 * The card names the act, shows the thing, and draws the chain. A deliverable it sends out links to its review screen.
 */
function ApproveForm({ interaction, companyId, reviewHref, sender, threadMode, hideDocumentSubject }: {
  sender?: string | undefined;
  interaction: TaskInteraction;
  companyId: string;
  reviewHref: string | null;
  threadMode?: "details" | "native" | undefined;
  hideDocumentSubject?: boolean | undefined;
}) {
  const t = useTranslations("interactions");
  const accept = useAcceptInteraction(companyId);
  const change = useRequestChange(companyId);
  const decline = useRejectInteraction(companyId);
  const [note, setNote] = useState<string | null>(null);
  // A rule for every tool of a connection lets tools through that write, delete or run code. The card asks once first.
  const [confirmEveryTool, setConfirmEveryTool] = useState(false);
  const parsed = ApprovePayload.safeParse(interaction.payload);
  const payload = parsed.success ? parsed.data : null;
  const shown = displayedApprovalAttempt(interaction);
  const busy = accept.isPending || change.isPending || decline.isPending;
  const company = useCompanyMaybe();
  const sendsOut = payload?.effect?.kind === "send_out";
  const versionedReview = !!payload?.revisionId && (sendsOut || payload.effect?.kind === "complete_task");
  const pinned = payload?.reviewedDocument;
  const reviewLink = pinned && company ? `/c/${company.slug}/inbox?view=required&item=question:${interaction.id}` : reviewHref ?? (company && versionedReview ? deliverableReviewHref(company.slug, interaction.taskId, interaction.id) : null);
  // Most held acts take only a yes or a no, and the server refuses a change on them. The card offers a decline in its
  // place. A no declines a new goal (PRD 4.2). The shared list says which acts take a change.
  const effect = payload?.effect;
  const sealed = effect ? !TAKES_A_CHANGE[effect.kind] : false;
  // A held tool call or a held hire reads from its payload: who asks, why, why it waits, and what each answer does.
  const { held, agentName, title } = useRequestWords(interaction, companyId,sender);
  // The act a rule held, and the rule as the server reads it now. Every held request names its rule.
  const act = heldActOf(interaction.payload);
  const rule = useHoldingRule(companyId, act ? (payload?.ruleId ?? null) : null);
  const answers = useToolCallAnswers(interaction.payload, held, companyId);
  const ruleText = rule.current?.text ?? ruleTextOf(payload?.detail);
  const detail = act ? detailBeforeRule(payload?.detail) : (payload?.detail ?? null);
  // Part E, Task E3b: a fault in an agent's runtime with one fix. The card asks in plain words and keeps the raw error under Details.
  const runtimeFix = effect?.kind === "turn_on_shell_network" ? effect : null;
  // The yes changes an agent's setting, so it needs what the agent's page needs. A person without it reads the card only.
  const mayConfigure = useCan(companyId, "agents:configure");
  const fixLocked = runtimeFix !== null && !mayConfigure;
  // In Inbox the active message already contains the target, reasons, schedule and warnings.
  // Keep change decisions and requests with extra material on their complete review path.
  if (threadMode === "details" && effect?.kind === "set_goal" && !effect.change &&
      detail && !payload?.subject && !payload?.attachments?.length && !pinned) {
    return <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted-foreground">
      <span>{t("held.goalApprovalEffect")}</span>
      {rule.href && <Link className="text-info-text hover:underline" href={rule.href}>{t("held.seeRule")}</Link>}
    </div>;
  }

  const content = (
    <>
      {runtimeFix ? (
        <>
          <p className="text-[13px] leading-[19px] text-muted-foreground">{t("runtimeFix.body", { agent: runtimeFix.agentName })}</p>
          <details className="min-w-0 text-[12px]">
            <summary className="cursor-pointer text-info-text">{t("runtimeFix.details")}</summary>
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 font-mono text-[12px] text-foreground">{runtimeFix.error}</pre>
          </details>
          {fixLocked ? <p className="text-[13px] leading-[19px] text-muted-foreground">{t("runtimeFix.notYours")}</p> : null}
        </>
      ) : null}
      {parsed.success ? null : <BlockedRequest />}
      {held ? <HeldRequestBody interaction={interaction} facts={held} subject={payload?.subject} agentName={agentName} companyId={companyId} rule={rule} answers={answers} /> : null}
      {detail && !held && !runtimeFix && !threadMode ? <Written text={detail} /> : null}
      {!threadMode && <RequestFiles companyId={companyId} attachments={payload?.attachments} />}
      {act && !held ? <RuleSection act={act} text={ruleText} href={rule.href} yours={isYours(rule)} /> : null}
      {effect && !held ? <ActAnswers effect={effect} /> : null}
      {payload?.subject && !held && !hideDocumentSubject ? <RequestSubject subject={payload.subject} compact={sender===undefined} tests={payload.effect?.kind === "accept_plan" ? payload.effect.tests : undefined} /> : null}
      {(sendsOut || versionedReview || pinned) && reviewLink ? (
        <Link href={reviewLink} className="self-start text-[13px] text-primary hover:underline">
          {pinned ? t("readTheDocument") : t("seeTheDeliverable")}
        </Link>
      ) : null}
      <ApprovalChain request={interaction} />
      {/*
        Every held request can stop its rule here. A held call allows its one tool in the answers below, so it shows the
        stop of the whole rule only once the rule offers it.
      */}
      {threadMode !== "details" && act && payload?.ruleId ? <StopAsking companyId={companyId} ruleId={rule.current?.id ?? payload.ruleId} requestId={interaction.id} act={act} holds={stillHolds(rule)} offered={rule.current} hideAllow={answers?.canAllow === true} onlyOffered={effect?.kind === "run_tool_call"} /> : null}
      {note === null ? null : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`interaction-${interaction.id}-note`}>{t("changeNote")}</Label>
          <Textarea id={`interaction-${interaction.id}-note`} rows={3} autoFocus placeholder={t("changeNotePlaceholder")} value={note} onChange={(event) => setNote(event.target.value)} />
        </div>
      )}
      {confirmEveryTool && held?.kind === "tool_call" ? (
        <AskOnce
          question={t("allowEveryTool.question", { connection: held.connectionName })}
          act={t("allowEveryTool.act")}
          keep={t("allowEveryTool.keep")}
          danger
          pending={busy}
          onAct={() => accept.mutate({ interactionId: interaction.id, body: { ...shown, allowConnection: true } })}
          onKeep={() => setConfirmEveryTool(false)}
        />
      ) : null}
      {pinned || versionedReview || threadMode === "details" ? null : <Actions inline={threadMode === "native"}>
        {note === null ? (
          <>
            {sealed ? (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => decline.mutate({ interactionId: interaction.id, body: { ...shown, reason: "" } })}>
                {t("decline")}
              </Button>
            ) : !threadMode ? (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => setNote("")}>
                {t("askForAChange")}
              </Button>
            ) : null}
            {answers?.canAllow ? (
              <Button variant="outline" size="sm" className="h-auto min-h-8 max-w-full whitespace-normal py-1.5" disabled={busy} onClick={() => (answers.everyTool ? setConfirmEveryTool(true) : accept.mutate({ interactionId: interaction.id, body: { ...shown, allowTool: true } }))}>
                {t(answers.everyTool ? "approveAndAllowConnection" : answers.setting ? "approveAndAllowTool" : "approveAndAllow")}
              </Button>
            ) : null}
            {fixLocked ? null : (
              <Button size="sm" disabled={busy || !parsed.success} onClick={() => accept.mutate({ interactionId: interaction.id, body: shown })}>
                {payload?.effect?.kind === "accept_plan" ? t("acceptThePlan") : runtimeFix ? t("runtimeFix.turnOn") : answers && held?.kind === "tool_call" && !held.remembers ? t("approveOnce") : t("approve")}
              </Button>
            )}
          </>
        ) : (
          <>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setNote(null)}>
              {t("cancel")}
            </Button>
            <Button size="sm" disabled={busy || note.trim() === ""} onClick={() => change.mutate({ interactionId: interaction.id, body: { ...shown, note: note.trim() } })}>
              {t("sendTheChange")}
            </Button>
          </>
        )}
      </Actions>}
    </>
  );
  if (threadMode) return <section className="grid gap-3">{content}</section>;
  return <Shell title={runtimeFix ? t("runtimeFix.title", { agent: runtimeFix.agentName }) : title}>{content}</Shell>;
}

/**
 * "Stop asking for this" on a held request. The rules screen uses the same confirm. The server drops the rule and
 * lets go ahead each request that no rule holds now, in every function the rule covers, this one too. So the confirm
 * counts them first, and nothing can be undone. "Ask me again from now on" writes the rule again with the same text,
 * act and setting. A deliverable says that the team publishes. Every other act says that the team acts.
 */
function StopAsking({ companyId, ruleId, requestId, act, holds, offered, hideAllow, onlyOffered }: { companyId: string; ruleId: string; requestId: string; act: ActKind; holds: boolean; offered: OfferedRule | null; hideAllow: boolean; onlyOffered: boolean }) {
  const tr = useTranslations("rules");
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [stoppedRule, setStopped] = useState<Rule | null>(null);
  // "Ask me again" writes a new rule with a new id. The card stops that rule from then on, and it holds.
  const [restored, setRestored] = useState<Rule | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  if (stoppedRule) {
    return (
      <StoppedAskingLine
        companyId={companyId}
        rule={stoppedRule}
        act={act}
        onRestored={(rule) => {
          queryClient.setQueryData(stoppedAskingKey(requestId), null);
          setRestored(rule);
          setStopped(null);
        }}
      />
    );
  }
  // A rule that a later change replaced or removed holds nothing now, so there is nothing to stop.
  if (!restored && !holds) return null;
  // A rule the person trusts shows its offers, with the same answers as the rules screen and Waiting on you.
  if (!restored && offered && offered.offers.some((offer) => offer.kind !== "allow_tool" || !hideAllow)) return <TrustOffer rule={offered} requestId={requestId} hideAllow={hideAllow} onStopped={setStopped} />;
  if (!restored && onlyOffered) return null;
  if (asking) {
    return (
      <StopAskingConfirm
        companyId={companyId}
        ruleId={restored?.id ?? ruleId}
        requestId={requestId}
        onStopped={(rule) => {
          setAsking(false);
          setStopped(rule);
        }}
        onKeep={() => {
          setAsking(false);
          requestAnimationFrame(() => opener.current?.focus());
        }}
      />
    );
  }
  return (
    <div>
      <Button ref={opener} variant="link" size="sm" className="h-auto p-0 text-muted-foreground" onClick={() => setAsking(true)}>
        {tr("stopAsking")}
      </Button>
    </div>
  );
}

/** The rule that the person stopped from this request's card in this session, or null. `StopAskingConfirm` writes it. */
function useStoppedAsking(requestId: string): Rule | null {
  const query = useQuery<Rule | null>({ queryKey: stoppedAskingKey(requestId), queryFn: () => null, enabled: false, staleTime: Infinity });
  return query.data ?? null;
}

/**
 * After a stop: the team acts with no request from now on, and "Ask me again" writes the rule again with the same
 * text, act and setting. A deliverable says that the team publishes. Every other act says that the team acts.
 */
function StoppedAskingLine({ companyId, rule, act, onRestored }: { companyId: string; rule: Rule; act: ActKind | null; onRestored: (rule: Rule) => void }) {
  const t = useTranslations("interactions");
  const restore = useCreateRule(companyId);
  const undo = () => restore.mutate({ businessFunctionId: rule.businessFunctionId, text: rule.text, act: rule.act, setting: rule.setting, effect: rule.effect, tool: rule.tool }, { onSuccess: onRestored });
  return (
    <p className="flex flex-wrap items-center gap-2 text-[13px] leading-[19px] text-muted-foreground">
      <span>{t((act ?? rule.act) === "send_out_deliverable" ? "stoppedAsking" : "stoppedAskingAct")}</span>
      <Button variant="link" size="sm" className="h-auto p-0" disabled={restore.isPending} onClick={undo}>
        {t("askAgain")}
      </Button>
    </p>
  );
}

/**
 * Task 2.1: a choice that is a file, such as one sample of a voice. The player or the picture sits above the label and
 * outside it, so playing the sample does not pick the choice.
 */
function OptionFile({ companyId, artifactId, label, children }: { companyId: string; artifactId: string | undefined; label: string; children: React.ReactNode }) {
  if (!artifactId) return <>{children}</>;
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-border/60 p-2.5">
      <RequestFile companyId={companyId} artifactId={artifactId} optionLabel={label} />
      {children}
    </div>
  );
}

/** The value "Something else" takes in a radio group. No option id can collide with it: ids are slugs. */
const OTHER = "__other__";

/**
 * P29: each question carries its number, and a line divides one from the next. "Something else" is the last
 * option, and its box appears only when the person chooses it.
 */
function QuestionsForm({ interaction, companyId }: { interaction: TaskInteraction; companyId: string }) {
  const t = useTranslations("interactions");
  const respond = useRespondToInteraction(companyId);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [otherOn, setOtherOn] = useState<Record<string, boolean>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const parsed = QuestionsPayload.safeParse(interaction.payload);
  if (!parsed.success) return <Shell title={interaction.title}>{null}</Shell>;
  const { questions } = parsed.data;

  // A question with no options takes words only, so its text box shows at once.
  const wordsOnly = (id: string) => questions.some((question) => question.id === id && question.options.length === 0 && question.allowOther);
  const answerFor = (id: string) => ({ optionIds: picked[id] ?? [], otherText: otherOn[id] || wordsOnly(id) ? (other[id] ?? "").trim() : "" });
  const answered = (id: string) => answerFor(id).optionIds.length > 0 || answerFor(id).otherText !== "";
  const ready = questions.every((question) => !question.required || answered(question.id));
  const numbered = questions.length > 1;
  // One question of one line whose title only repeats it: the card shows the whole question once, as its heading. A
  // question with line breaks keeps the title as the heading and shows its own text as Markdown under it.
  const asHeading = !numbered && repeats(interaction.title, questions[0]!.prompt) && isOneLine(questions[0]!.prompt);

  const submit = () => {
    const answers = questions
      .filter((question) => answered(question.id))
      .map((question) => {
        const { optionIds, otherText } = answerFor(question.id);
        return { questionId: question.id, optionIds, ...(otherText ? { otherText } : {}) };
      });
    respond.mutate({ interactionId: interaction.id, body: { answers } });
  };

  return (
    <Shell title={asHeading ? questions[0]!.prompt : interaction.title}>
      <RequestFiles companyId={companyId} attachments={parsed.data.attachments} />
      {questions.map((question, index) => {
        // The legend names the group of choices, so it holds a short name. A long question names the group by the
        // card's title or its first line, and its whole text, as Markdown, describes the group.
        const short = isShort(question.prompt);
        const words = short ? question.prompt : numbered ? firstLine(question.prompt) : interaction.title;
        const name = numbered ? `${index + 1}. ${words}` : words;
        const textId = `${interaction.id}-${question.id}-text`;
        const otherId = `${question.id}-${OTHER}`;
        return (
          <fieldset key={question.id} aria-describedby={asHeading || short ? undefined : textId} className="flex flex-col gap-2 border-t border-border/60 pt-3 first-of-type:border-t-0 first-of-type:pt-0">
            <legend className="sr-only">{name}</legend>
            {asHeading ? null : (
              // A short question is the legend's own words, so a screen reader reads it once.
              <div id={textId} aria-hidden={short ? true : undefined} className="flex gap-1 pb-1 text-[13px] leading-[19px] text-foreground">
                {numbered ? <span className="shrink-0">{index + 1}.</span> : null}
                <Written text={question.prompt} className="min-w-0 flex-1" />
              </div>
            )}
            {wordsOnly(question.id) ? null : question.selectionMode === "single" ? (
              <RadioGroup
                aria-label={name}
                value={otherOn[question.id] ? OTHER : (picked[question.id]?.[0] ?? "")}
                onValueChange={(next) => {
                  setOtherOn((current) => ({ ...current, [question.id]: next === OTHER }));
                  setPicked((current) => ({ ...current, [question.id]: next === OTHER ? [] : [next] }));
                }}
              >
                {[...question.options, ...(question.allowOther ? [{ id: OTHER, label: t("other") }] : [])].map((option) => (
                  <OptionFile key={option.id} companyId={companyId} artifactId={"artifactId" in option ? option.artifactId : undefined} label={option.label}>
                    <label htmlFor={`${question.id}-${option.id}`} className="flex cursor-pointer items-center gap-2 text-[13px] text-foreground">
                      <RadioGroupItem id={`${question.id}-${option.id}`} value={option.id} aria-labelledby={`${question.id}-${option.id}-label`} />
                      <span id={`${question.id}-${option.id}-label`}>{option.label}</span>
                    </label>
                  </OptionFile>
                ))}
              </RadioGroup>
            ) : (
              <>
                {question.options.map((option) => (
                  <OptionFile key={option.id} companyId={companyId} artifactId={option.artifactId} label={option.label}>
                    <label htmlFor={`${question.id}-${option.id}`} className="flex cursor-pointer items-center gap-2 text-[13px] text-foreground">
                      <Checkbox
                        id={`${question.id}-${option.id}`}
                        aria-labelledby={`${question.id}-${option.id}-label`}
                        checked={(picked[question.id] ?? []).includes(option.id)}
                        onCheckedChange={(checked) =>
                          setPicked((current) => {
                            const selected = new Set(current[question.id] ?? []);
                            if (checked === true) selected.add(option.id);
                            else selected.delete(option.id);
                            return { ...current, [question.id]: question.options.filter((candidate) => selected.has(candidate.id)).map((candidate) => candidate.id) };
                          })
                        }
                      />
                      <span id={`${question.id}-${option.id}-label`}>{option.label}</span>
                    </label>
                  </OptionFile>
                ))}
                {question.allowOther ? (
                  <label htmlFor={otherId} className="flex cursor-pointer items-center gap-2 text-[13px] text-foreground">
                    <Checkbox id={otherId} aria-labelledby={`${otherId}-label`} checked={otherOn[question.id] === true} onCheckedChange={(checked) => setOtherOn((current) => ({ ...current, [question.id]: checked === true }))} />
                    <span id={`${otherId}-label`}>{t("other")}</span>
                  </label>
                ) : null}
              </>
            )}
            {question.allowOther && (otherOn[question.id] || wordsOnly(question.id)) ? (
              <Textarea
                aria-label={t("otherAnswer")}
                rows={2}
                autoFocus={!wordsOnly(question.id)}
                placeholder={t("otherPlaceholder")}
                value={other[question.id] ?? ""}
                onChange={(event) => setOther((current) => ({ ...current, [question.id]: event.target.value }))}
              />
            ) : null}
          </fieldset>
        );
      })}
      <Actions>
        <Button size="sm" disabled={!ready || respond.isPending} onClick={submit}>
          {t("submit")}
        </Button>
      </Actions>
    </Shell>
  );
}

/** The reason a refusal needs, revealed only once the operator has chosen to refuse. */
function RejectReason({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (next: string) => void }) {
  const t = useTranslations("interactions");
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} rows={2} placeholder={t("reasonPlaceholder")} value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

/**
 * A yes or a no. A question the person answers in words (`inWords`) also shows a text field, and the yes sends
 * the words as its note. Run five saved the button label as the answer, because the card had no field.
 */
function ConfirmationForm({ interaction, companyId, hideAccept }: { interaction: TaskInteraction; companyId: string; hideAccept: boolean }) {
  const t = useTranslations("interactions");
  const accept = useAcceptInteraction(companyId);
  const reject = useRejectInteraction(companyId);
  const [reason, setReason] = useState<string | null>(null);
  const [words, setWords] = useState("");
  const parsed = ConfirmationPayload.safeParse(interaction.payload);
  if (!parsed.success) return <Shell title={interaction.title}>{null}</Shell>;
  const payload = parsed.data;
  const busy = accept.isPending || reject.isPending;

  const refuse = () => {
    if (payload.rejectRequiresReason && reason === null) return setReason("");
    reject.mutate({ interactionId: interaction.id, body: { reason: (reason ?? "").trim() } });
  };

  return (
    <Shell title={interaction.title}>
      <Prompt title={interaction.title} prompt={payload.prompt} />
      {payload.details ? (
        <Disclosure label={t("details")}>
          <Written text={payload.details} className="text-muted-foreground" />
        </Disclosure>
      ) : null}
      {payload.inWords && reason === null ? (
        <Textarea
          aria-label={t("otherAnswer")}
          rows={4}
          maxLength={4000}
          placeholder={t("otherPlaceholder")}
          value={words}
          onChange={(event) => setWords(event.target.value)}
        />
      ) : null}
      {reason === null ? null : <RejectReason id={`interaction-${interaction.id}-reason`} label={t("reason")} value={reason} onChange={setReason} />}
      <Actions>
        <Button variant="outline" size="sm" disabled={busy} onClick={refuse}>
          {payload.rejectLabel}
        </Button>
        {reason === null ? (
          hideAccept ? null : (
          <Button
            size="sm"
            disabled={busy || (payload.inWords && words.trim() === "")}
            onClick={() => accept.mutate({ interactionId: interaction.id, body: payload.inWords ? { note: words.trim() } : {} })}
          >
            {payload.acceptLabel}
          </Button>
          )
        ) : (
          <Button size="sm" disabled={busy || reason.trim() === ""} onClick={refuse}>
            {t("submit")}
          </Button>
        )}
      </Actions>
    </Shell>
  );
}

function CheckboxForm({ interaction, companyId }: { interaction: TaskInteraction; companyId: string }) {
  const t = useTranslations("interactions");
  const accept = useAcceptInteraction(companyId);
  const reject = useRejectInteraction(companyId);
  const parsed = CheckboxPayload.safeParse(interaction.payload);
  const [ticked, setTicked] = useState<string[]>(parsed.success ? parsed.data.defaultSelectedOptionIds : []);
  const [reason, setReason] = useState<string | null>(null);
  if (!parsed.success) return <Shell title={interaction.title}>{null}</Shell>;
  const payload = parsed.data;
  const busy = accept.isPending || reject.isPending;
  const chosen = payload.options.filter((option) => ticked.includes(option.id)).map((option) => option.id);
  const withinBounds = chosen.length >= payload.minSelected && (payload.maxSelected === undefined || chosen.length <= payload.maxSelected);

  const refuse = () => {
    if (payload.rejectRequiresReason && reason === null) return setReason("");
    reject.mutate({ interactionId: interaction.id, body: { reason: (reason ?? "").trim() } });
  };

  return (
    <Shell title={interaction.title}>
      <Prompt title={interaction.title} prompt={payload.prompt} />
      {payload.details ? (
        <Disclosure label={t("details")}>
          <Written text={payload.details} className="text-muted-foreground" />
        </Disclosure>
      ) : null}
      <div className="flex flex-col gap-2">
        {payload.options.map((option) => (
          <label key={option.id} htmlFor={`${interaction.id}-${option.id}`} className="flex cursor-pointer items-center gap-2 text-[13px] text-foreground">
            <Checkbox
              id={`${interaction.id}-${option.id}`}
              aria-labelledby={`${interaction.id}-${option.id}-label`}
              checked={ticked.includes(option.id)}
              onCheckedChange={(checked) => setTicked((current) => (checked === true ? [...current, option.id] : current.filter((id) => id !== option.id)))}
            />
            <span id={`${interaction.id}-${option.id}-label`}>{option.label}</span>
          </label>
        ))}
      </div>
      {reason === null ? null : <RejectReason id={`interaction-${interaction.id}-reason`} label={t("reason")} value={reason} onChange={setReason} />}
      <Actions>
        <Button variant="outline" size="sm" disabled={busy} onClick={refuse}>
          {payload.rejectLabel}
        </Button>
        {reason === null ? (
          <Button size="sm" disabled={busy || !withinBounds} onClick={() => accept.mutate({ interactionId: interaction.id, body: { selectedOptionIds: chosen } })}>
            {payload.acceptLabel}
          </Button>
        ) : (
          <Button size="sm" disabled={busy || reason.trim() === ""} onClick={refuse}>
            {t("submit")}
          </Button>
        )}
      </Actions>
    </Shell>
  );
}

function VerdictsForm({ interaction, companyId }: { interaction: TaskInteraction; companyId: string }) {
  const t = useTranslations("interactions");
  const submitVerdicts = useSubmitVerdicts(companyId);
  const [chosen, setChosen] = useState<Record<string, Verdict>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const parsed = ItemVerdictsPayload.safeParse(interaction.payload);
  if (!parsed.success) return <Shell title={interaction.title}>{null}</Shell>;
  const payload = parsed.data;

  const needsReason = (item: string) => {
    const verdict = chosen[item];
    return verdict !== undefined && payload.requireReasonOn.includes(verdict);
  };
  const ready = payload.items.every((item) => chosen[item.id] !== undefined && (!needsReason(item.id) || (reasons[item.id] ?? "").trim() !== ""));

  return (
    <Shell title={interaction.title}>
      <Prompt title={interaction.title} prompt={payload.prompt} />
      {payload.items.map((item) => (
        <div key={item.id} className="flex flex-col gap-2 border-t border-border/40 pt-3 first:border-t-0 first:pt-0">
          <p className="text-[13px] leading-[19px] text-foreground">{item.label}</p>
          {item.description ? <Written text={item.description} className="gap-2 text-[12px] leading-[17px] text-muted-foreground" /> : null}
          <RadioGroup aria-label={item.label} className="flex flex-wrap gap-4" value={chosen[item.id] ?? ""} onValueChange={(next) => setChosen((current) => ({ ...current, [item.id]: next as Verdict }))}>
            {payload.verdicts.map((verdict) => (
              <label key={verdict} htmlFor={`${item.id}-${verdict}`} className="flex cursor-pointer items-center gap-2 text-[13px] text-foreground">
                <RadioGroupItem id={`${item.id}-${verdict}`} value={verdict} aria-label={t("verdictFor", { item: item.label, verdict: t(`verdict.${verdict}`) })} />
                <span aria-hidden>{t(`verdict.${verdict}`)}</span>
              </label>
            ))}
          </RadioGroup>
          {needsReason(item.id) ? (
            <RejectReason id={`${item.id}-reason`} label={t("reasonFor", { item: item.label })} value={reasons[item.id] ?? ""} onChange={(next) => setReasons((current) => ({ ...current, [item.id]: next }))} />
          ) : null}
        </div>
      ))}
      <Actions>
        <Button
          size="sm"
          disabled={!ready || submitVerdicts.isPending}
          onClick={() =>
            submitVerdicts.mutate({
              interactionId: interaction.id,
              body: { verdicts: payload.items.map((item) => ({ id: item.id, verdict: chosen[item.id] as Verdict, reason: (reasons[item.id] ?? "").trim() })) },
            })
          }
        >
          {t("submit")}
        </Button>
      </Actions>
    </Shell>
  );
}

function SuggestedTasksForm({ interaction, companyId }: { interaction: TaskInteraction; companyId: string }) {
  const t = useTranslations("interactions");
  const accept = useAcceptInteraction(companyId);
  const parsed = SuggestedTasksPayload.safeParse(interaction.payload);
  // Everything is ticked to start: the agent is suggesting work it already thinks is worth doing.
  const [ticked, setTicked] = useState<string[]>(parsed.success ? parsed.data.tasks.map((suggested) => suggested.clientKey) : []);
  if (!parsed.success) return <Shell title={interaction.title}>{null}</Shell>;
  const payload = parsed.data;
  const chosen = payload.tasks.filter((suggested) => ticked.includes(suggested.clientKey)).map((suggested) => suggested.clientKey);

  return (
    <Shell title={interaction.title}>
      <Prompt title={interaction.title} prompt={payload.prompt} />
      <div className="flex flex-col gap-2">
        {payload.tasks.map((suggested) => (
          <label key={suggested.clientKey} htmlFor={`${interaction.id}-${suggested.clientKey}`} className="flex cursor-pointer items-start gap-2 text-[13px] text-foreground">
            <Checkbox
              id={`${interaction.id}-${suggested.clientKey}`}
              aria-labelledby={`${interaction.id}-${suggested.clientKey}-label`}
              className="mt-0.5"
              checked={ticked.includes(suggested.clientKey)}
              onCheckedChange={(checked) => setTicked((current) => (checked === true ? [...current, suggested.clientKey] : current.filter((key) => key !== suggested.clientKey)))}
            />
            <span id={`${interaction.id}-${suggested.clientKey}-label`}>{suggested.title}</span>
          </label>
        ))}
      </div>
      <Actions>
        <Button size="sm" disabled={chosen.length === 0 || accept.isPending} onClick={() => accept.mutate({ interactionId: interaction.id, body: { selectedClientKeys: chosen } })}>
          {t("create")}
        </Button>
      </Actions>
    </Shell>
  );
}

/** Option ids, item ids, and suggestion keys back to the words the agent used, so a resolved card reads as an answer. */
function labelsOf(interaction: TaskInteraction): Map<string, string> {
  const out = new Map<string, string>();
  const questions = QuestionsPayload.safeParse(interaction.payload);
  if (questions.success) for (const question of questions.data.questions) for (const option of question.options) out.set(option.id, option.label);
  const checkbox = CheckboxPayload.safeParse(interaction.payload);
  if (checkbox.success) for (const option of checkbox.data.options) out.set(option.id, option.label);
  const verdicts = ItemVerdictsPayload.safeParse(interaction.payload);
  if (verdicts.success) for (const item of verdicts.data.items) out.set(item.id, item.label);
  const suggested = SuggestedTasksPayload.safeParse(interaction.payload);
  if (suggested.success) for (const task of suggested.data.tasks) out.set(task.clientKey, task.title);
  return out;
}

const asRecords = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((entry): entry is Record<string, unknown> => typeof entry === "object" && entry !== null) : []);
const asStrings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : []);

function InboxReply({ companyId, messageId }: { companyId: string; messageId: string }) {
  const slug = useCompanyMaybe()?.slug;
  const t = useTranslations("interactions");
  const { data } = useQuery({
    queryKey: ["company", companyId, "inbox-message", messageId],
    queryFn: ({ signal }) => apiFetch(`/companies/${companyId}/mailbox/messages/${encodeURIComponent(messageId)}`, { schema: SavedInboxMessage, signal }),
  });
  return (
    <div className="flex flex-col items-start gap-1">
      {data?.body ? <Written text={data.body} /> : <p className="text-[13px] text-muted-foreground">{t("answeredInInbox")}</p>}
      {data && slug ? <Link className="text-[13px] text-primary underline" href={`/c/${slug}/inbox?item=${data.threadId}`}>{t("viewInboxReply")}</Link> : null}
    </div>
  );
}

/** What was answered, in the operator's own choices, with no buttons: the thread is the record, not a second form. */
function ResolvedCard({ interaction, companyId, slug }: { interaction: TaskInteraction; companyId: string; slug: string | null | undefined }) {
  const t = useTranslations("interactions");
  const queryClient = useQueryClient();
  // The person stopped the rule on this card, and the stop let the request go ahead.
  const stopped = useStoppedAsking(interaction.id);
  const { title } = useRequestWords(interaction, companyId);
  const labels = labelsOf(interaction);
  const name = (id: string) => labels.get(id) ?? id;
  const result = interaction.result ?? {};
  // `value` is the labels of the choices. `text` is what the person wrote, and `asked` is the question the agent
  // wrote. Both are Markdown, so a note keeps its line breaks and lists.
  const lines: { prompt: string | null; asked?: string; value: string; text?: string }[] = [];

  for (const answer of asRecords(result.answers)) {
    const chosen = asStrings(answer.optionIds).map(name);
    const free = typeof answer.otherText === "string" ? answer.otherText.trim() : "";
    const asked = QuestionsPayload.safeParse(interaction.payload).data?.questions.find((question) => question.id === answer.questionId)?.prompt;
    if (chosen.length > 0 || free) lines.push({ prompt: null, ...(asked ? { asked } : {}), value: chosen.join(", "), ...(free ? { text: free } : {}) });
  }
  for (const verdict of asRecords(result.verdicts)) {
    const kind = typeof verdict.verdict === "string" ? verdict.verdict : "";
    const reason = typeof verdict.reason === "string" ? verdict.reason.trim() : "";
    lines.push({ prompt: name(String(verdict.id)), value: kind ? t(`verdict.${kind}`) : "", ...(reason ? { text: reason } : {}) });
  }
  for (const id of [...asStrings(result.selectedOptionIds), ...asStrings(result.selectedClientKeys)]) lines.push({ prompt: null, value: name(id) });
  if (typeof result.reason === "string" && result.reason.trim()) lines.push({ prompt: t("reason"), value: "", text: result.reason.trim() });
  // A question answered in words holds the answer in the note.
  const inWords = interaction.kind === "confirmation" && ConfirmationPayload.safeParse(interaction.payload).data?.inWords === true;
  if (typeof result.note === "string" && result.note.trim()) lines.push({ prompt: inWords ? t("otherAnswer") : t("yourNote"), value: "", text: result.note.trim() });

  return (
    <Shell title={title}>
      <Badge variant="neutral">{t(interaction.status)}</Badge>
      {typeof result.requestMessageId === "string" && <InboxReply companyId={companyId} messageId={result.requestMessageId} />}
      {lines.length === 0 && typeof result.requestMessageId !== "string" ? (
        <p className="text-[13px] text-muted-foreground">{t("noAnswer")}</p>
      ) : (
        lines.map((line, index) => (
          <div key={`${index}-${line.value}`} className="flex flex-col gap-0.5">
            {line.prompt ? <p className="text-[12px] leading-[17px] text-muted-foreground">{line.prompt}</p> : null}
            {line.asked ? <Written text={line.asked} className="gap-2 text-[12px] leading-[17px] text-muted-foreground" /> : null}
            {line.value ? <p className="text-[13px] leading-[19px] text-foreground">{line.value}</p> : null}
            {line.text ? <Written text={line.text} /> : null}
          </div>
        ))
      )}
      {stopped && interaction.status === "accepted" ? <StoppedAskingLine companyId={companyId} rule={stopped} act={heldActOf(interaction.payload)} onRestored={() => queryClient.setQueryData(stoppedAskingKey(interaction.id), null)} /> : null}
      {/* A setup answer can start the team's work. The card says what it started, so the page is never silent. */}
      {slug && interaction.payload.setup === true && interaction.status !== "withdrawn" ? <AnswerOutcomeBlock companyId={companyId} taskId={interaction.taskId} interactionId={interaction.id} slug={slug} /> : null}
    </Shell>
  );
}
