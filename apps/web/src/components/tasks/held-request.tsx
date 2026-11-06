"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { heldRequestFacts, isCodeArgument, isReasonArgument, OLD_ARGUMENT_PREVIEW_CHARS, ARGUMENT_PREVIEW_CHARS, type ApprovalSubject, type HeldRequestFacts, type TaskComment, type TaskInteraction } from "@hindsight-os/shared";
import { Badge, Button } from "@hindsight-os/ui";
import { useThread } from "@/lib/api/tasks";
import { heldChipKey, heldTitle } from "@/lib/held-request";
import { useAgentLabel } from "@/components/actor-chip";
import { Markdown } from "@/components/markdown";

/** A value longer than this many characters folds, with a button to show all of it. */
const FOLD_CHARS = 240;
/** Code longer than this many lines folds, with a button to show all of it. */
const FOLD_LINES = 12;

/**
 * The agent's own explanation of a held request: the first comment the asking agent wrote on the request's task
 * after it asked. The hold result tells the agent to write it. A comment that waits for a person to publish it does
 * not count.
 */
export function explanationOf(comments: readonly TaskComment[], interaction: Pick<TaskInteraction, "createdAt" | "requestedByAgentId">, agentId: string | null): TaskComment | null {
  const asker = interaction.requestedByAgentId ?? agentId;
  if (!asker) return null;
  const since = Date.parse(interaction.createdAt);
  return (
    comments
      .filter((comment) => comment.author?.kind === "agent" && comment.author.id === asker)
      .filter((comment) => comment.sourceTrust?.state !== "quarantined")
      .filter((comment) => Date.parse(comment.createdAt) >= since)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] ?? null
  );
}

/**
 * The facts and the title of a request. A held tool call or a held hire gets its title from the payload, so an old
 * request reads the same as a new one. Every other request keeps its stored title.
 */
export function useRequestWords(interaction: TaskInteraction, companyId: string): { held: HeldRequestFacts | null; agentName: string | null; title: string } {
  const t = useTranslations("interactions.held");
  const agentLabel = useAgentLabel(companyId);
  const held = interaction.kind === "approve" ? heldRequestFacts(interaction.payload) : null;
  const askerId = interaction.requestedByAgentId ?? (held?.kind === "tool_call" ? held.agentId : null);
  const agentName = askerId ? agentLabel({ id: askerId }) : null;
  return { held, agentName, title: held ? heldTitle(t, held, agentName) : interaction.title };
}

/**
 * The held request a task exists for, when the task exists only for one. The server made the task with the request's
 * old title and its rule sentence as the description. Null when the task has no such request.
 */
export function ownHeldRequest(requests: readonly TaskInteraction[]): TaskInteraction | null {
  return requests.find((request) => request.kind === "approve" && (request.payload as { closesTask?: unknown } | null)?.closesTask === true && heldRequestFacts(request.payload) !== null) ?? null;
}

/** The detail the server wrote on a request, or null. */
export const detailOf = (request: TaskInteraction): string | null => {
  const detail = (request.payload as { detail?: unknown } | null)?.detail;
  return typeof detail === "string" ? detail : null;
};

/**
 * The title a task shows. A task that exists only for a held request shows the request's title in words, while the
 * person has not renamed it. Every other task shows its own title.
 */
export function useTaskShownTitle(task: { title: string }, requests: readonly TaskInteraction[], companyId: string): string {
  const own = ownHeldRequest(requests);
  const words = useRequestWordsOrNull(own, companyId);
  return own && words && task.title === own.title ? words : task.title;
}

function useRequestWordsOrNull(interaction: TaskInteraction | null, companyId: string): string | null {
  const t = useTranslations("interactions.held");
  const agentLabel = useAgentLabel(companyId);
  if (!interaction) return null;
  const held = heldRequestFacts(interaction.payload);
  if (!held) return null;
  const askerId = interaction.requestedByAgentId ?? (held.kind === "tool_call" ? held.agentId : null);
  return heldTitle(t, held, askerId ? agentLabel({ id: askerId }) : null);
}

/** One heading of the card's sections. */
function Heading({ children }: { children: React.ReactNode }) {
  return <h4 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{children}</h4>;
}

/**
 * A held tool call or a held hire, in the order a person decides it.
 *
 * 1. Why the agent asks: its comment on the task first. With no comment, the card says so and shows the reason the
 *    call carries.
 * 2. Why it waits: the rule in the person's words, and why this act matched it.
 * 3. What Approve does, and what Decline does.
 * 4. The thing itself: the call's values, with code in a code block, or the hire's charter.
 */
export function HeldRequestBody({ interaction, facts, subject, agentName, companyId }: { interaction: TaskInteraction; facts: HeldRequestFacts; subject: ApprovalSubject | undefined; agentName: string | null; companyId: string }) {
  const t = useTranslations("interactions.held");
  const agent = agentName ?? t("anAgent");
  const thread = useThread(companyId, interaction.taskId);
  const comments = (thread.data?.items ?? []).flatMap((item) => (item.type === "comment" ? [item.comment] : []));
  const explanation = explanationOf(comments, interaction, facts.kind === "tool_call" ? facts.agentId : null);

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-1.5" data-testid="held-explanation">
        <Heading>{t("explanationHeading", { agent })}</Heading>
        {explanation ? (
          <div className="rounded-md border border-border bg-muted/40 p-3">
            <Markdown className="text-[13px] leading-[19px]">{explanation.body}</Markdown>
            <p className="mt-1 text-[12px] text-muted-foreground">{t("explanationBy", { agent })}</p>
          </div>
        ) : (
          <p className="text-[13px] leading-[19px] text-muted-foreground" data-testid="held-no-explanation">
            {t("noExplanation", { agent })}
          </p>
        )}
        {facts.reason ? (
          <p className="text-[13px] leading-[19px] text-foreground" data-testid="held-reason">
            {t(facts.kind === "hire" ? "hireReason" : "statedReason", { agent, reason: facts.reason })}
          </p>
        ) : facts.kind === "tool_call" && !explanation ? (
          <p className="text-[13px] leading-[19px] text-muted-foreground">{t("noStatedReason")}</p>
        ) : null}
        {facts.kind === "tool_call" && facts.runsCode ? <p className="text-[13px] leading-[19px] text-foreground">{t("readCode", { agent })}</p> : null}
      </section>

      <section className="flex flex-col gap-1.5" data-testid="held-why">
        <Heading>{t("whyHeldHeading")}</Heading>
        {facts.ruleText ? <p className="text-[13px] leading-[19px] text-foreground">{t("ruleQuote", { rule: facts.ruleText })}</p> : null}
        <p className="text-[13px] leading-[19px] text-foreground">{t(matchKey(facts))}</p>
      </section>

      <section className="flex flex-col gap-1.5" data-testid="held-answer">
        <Heading>{t("answerHeading")}</Heading>
        {facts.kind === "tool_call" ? (
          <>
            <p className="text-[13px] leading-[19px] text-foreground">
              {t("approveTool", { agent })} {facts.ruleAct === "delete_outside" ? t("approveToolAgain") : facts.remembers ? t("approveToolRemembers") : null}
            </p>
            <p className="text-[13px] leading-[19px] text-foreground">{t("declineTool", { agent })}</p>
            {facts.riskLevel === "destructive" && !facts.runsCode ? <p className="text-[13px] font-medium leading-[19px] text-danger-text">{t("cannotUndo")}</p> : null}
          </>
        ) : (
          <>
            <p className="text-[13px] leading-[19px] text-foreground">{t("approveHire", { name: facts.name })}</p>
            <p className="text-[13px] leading-[19px] text-foreground">{t("declineHire", { name: facts.name, agent })}</p>
          </>
        )}
      </section>

      {facts.kind === "tool_call" && subject?.kind === "tool_call" ? <CallValues facts={facts} subject={subject} /> : null}
      {facts.kind === "hire" && subject?.kind === "hire" && subject.charter.trim() !== "" ? (
        <section className="flex flex-col gap-1.5">
          <Heading>{t("charterHeading", { name: facts.name })}</Heading>
          <Markdown className="max-h-64 overflow-y-auto text-[13px]">{subject.charter}</Markdown>
        </section>
      ) : null}
    </div>
  );
}

/** Why this act matched the rule, as a message key. */
function matchKey(facts: HeldRequestFacts): string {
  if (facts.kind === "hire") return "matchHire";
  if (facts.ruleAct === "delete_outside") return facts.runsCode ? "matchRunsCode" : "matchDestructive";
  if (facts.ruleAct === "new_kind_of_act") return "matchNewKind";
  return "matchPolicy";
}

/**
 * The values of a tool call that no rule held, such as one an agent sent with `request_approval`. The same chip and
 * values as a held call, and nothing hides behind a disclosure.
 */
export function ToolCallValues({ subject }: { subject: Extract<ApprovalSubject, { kind: "tool_call" }> }) {
  const facts = heldRequestFacts({ title: "x", effect: { kind: "run_tool_call", toolActionRequestId: "00000000-0000-7000-8000-000000000000" }, subject });
  if (facts?.kind !== "tool_call") return null;
  // A call nobody held shows the agent's reason among its values.
  return <CallValues facts={{ ...facts, reason: null }} subject={subject} />;
}

/** The values the call sends. The agent's reason is shown above, so it is not repeated here. */
function CallValues({ facts, subject }: { facts: Extract<HeldRequestFacts, { kind: "tool_call" }>; subject: Extract<ApprovalSubject, { kind: "tool_call" }> }) {
  const t = useTranslations("interactions.held");
  const tt = useTranslations("tools");
  const chip = heldChipKey(facts);
  const values = subject.argumentsPreview.filter((argument) => !(isReasonArgument(argument.key) && argument.value.trim() === facts.reason));
  return (
    <section className="flex flex-col gap-2" data-testid="held-call">
      <div className="flex flex-wrap items-center gap-2">
        <Heading>{t("callHeading")}</Heading>
        <Badge variant={chip === "read" ? "neutral" : chip === "write" ? "warning" : "destructive"} data-testid="held-chip">
          {t(`chip.${chip}`)}
        </Badge>
      </div>
      <p className="text-[12px] text-muted-foreground">
        {facts.tool} · {t("through", { connection: facts.connectionName })}
      </p>
      {values.length === 0 ? (
        <p className="text-[12px] text-muted-foreground">{tt("audit.noArguments")}</p>
      ) : (
        <dl className="flex flex-col gap-2">
          {values.map((argument) => (
            <div key={argument.key} className="flex min-w-0 flex-col gap-1">
              <dt className="font-mono text-[12px] text-muted-foreground">{argument.key}</dt>
              <dd className="min-w-0">
                <Value value={argument.value} code={isCodeArgument(argument.key)} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

/** One value. Code sits in a code block. A long value folds, and one button shows all of it. */
function Value({ value, code }: { value: string; code: boolean }) {
  const t = useTranslations("interactions.held");
  const [open, setOpen] = useState(false);
  const lines = value.split("\n");
  const long = code ? lines.length > FOLD_LINES : value.length > FOLD_CHARS;
  const shown = open || !long ? value : code ? lines.slice(0, FOLD_LINES).join("\n") : `${value.slice(0, FOLD_CHARS).trimEnd()}…`;
  // A value as long as the cut was cut. The call still sends the whole value.
  const cut = value.length === OLD_ARGUMENT_PREVIEW_CHARS || value.length === ARGUMENT_PREVIEW_CHARS;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {code ? (
        <pre data-testid="held-code" className="max-w-full overflow-x-auto rounded-md border border-border bg-muted/60 p-3 font-mono text-[12px] leading-[18px] text-foreground">
          <code>{shown}</code>
        </pre>
      ) : (
        <p className="whitespace-pre-wrap break-words text-[13px] leading-[19px] text-foreground">{shown}</p>
      )}
      {long ? (
        <Button variant="link" size="sm" className="h-auto self-start p-0 text-[12px]" aria-expanded={open} onClick={() => setOpen((now) => !now)}>
          {open ? t("showLess") : t("showAll")}
        </Button>
      ) : null}
      {cut && (open || !long) ? <p className="text-[12px] text-muted-foreground">{t("cutNote", { count: value.length })}</p> : null}
    </div>
  );
}
