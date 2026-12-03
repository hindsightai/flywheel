"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ApprovePayload, heldRequestFacts, heldSettingWords, isCodeArgument, isReasonArgument, readsAsPermission, OLD_ARGUMENT_PREVIEW_CHARS, ARGUMENT_PREVIEW_CHARS, type ActKind, type ApprovalSubject, type HeldRequestFacts, type RequestEffect, type Rule, type TaskComment, type TaskInteraction } from "@hindsight-os/shared";
import { Badge, Button } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCan } from "@/lib/api/me";
import { useRuleHistory } from "@/lib/api/rules";
import { useBusinessFunctions, useTeams } from "@/lib/api/teams";
import { useThread } from "@/lib/api/tasks";
import { useCompanyMaybe } from "@/components/company-context";
import { teamHref } from "@/components/nav-items";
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
export function useRequestWords(interaction: TaskInteraction, companyId: string, sender?:string): { held: HeldRequestFacts | null; agentName: string | null; title: string } {
  const t = useTranslations("interactions.held");
  const agentLabel = useAgentLabel(companyId);
  const held = interaction.kind === "approve" ? heldRequestFacts(interaction.payload) : null;
  const askerId = interaction.requestedByAgentId ?? (held?.kind === "tool_call" ? held.agentId : null);
  const agentName = sender ?? (askerId ? agentLabel({ id: askerId }) : null);
  return { held, agentName, title: held ? heldTitle(t, held, agentName) : interaction.title };
}

/**
 * The held request a task exists for, when the task exists only for one. The server made the task with the request's
 * old title and its rule sentence as the description. Null when the task has no such request.
 */
function ownHeldRequest(requests: readonly TaskInteraction[]): TaskInteraction | null {
  return requests.find((request) => request.kind === "approve" && (request.payload as { closesTask?: unknown } | null)?.closesTask === true && heldRequestFacts(request.payload) !== null) ?? null;
}

/** The detail the server wrote on a request, or null. */
const detailOf = (request: TaskInteraction): string | null => {
  const detail = (request.payload as { detail?: unknown } | null)?.detail;
  return typeof detail === "string" ? detail : null;
};

/**
 * True when the task exists for a request whose card says it all, and the description of the task is the detail the
 * server wrote on that request. A held tool call, a held hire and a request for a north star have such a card. The
 * page of the task then shows no description above the card. A description that a person changed differs from the
 * detail and shows.
 */
export function ownRequestSaysDescription(requests: readonly TaskInteraction[], description: string): boolean {
  const says = (request: TaskInteraction) => detailOf(request)?.trim() === description.trim();
  const held = ownHeldRequest(requests);
  if (held && says(held)) return true;
  return requests.some((request) => {
    const payload = request.payload as { closesTask?: unknown; effect?: { kind?: unknown } } | null;
    return request.kind === "approve" && payload?.closesTask === true && payload.effect?.kind === "change_north_star" && says(request);
  });
}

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

/** The rule that holds a request, as the server reads it now, and the link to it on the rules screen. */
export interface HoldingRule {
  /** The newest row of the rule. Null while it loads, or when the server cannot read it. */
  current: Rule | null;
  /** The rule's row on its team's rules screen, or on the organization's. Null until the card knows the team. */
  href: string | null;
}

/**
 * The rule a held request names. A change of a rule writes a new row, so the card reads the rule's history and
 * takes the newest row. The link names the row, and the rules screen scrolls to it.
 */
export function useHoldingRule(companyId: string, ruleId: string | null): HoldingRule {
  // The card links by the organization's slug. Outside an organization's route it draws no link.
  const slug = useCompanyMaybe()?.slug ?? null;
  const history = useRuleHistory(companyId, ruleId ?? "", ruleId !== null);
  const current = history.data?.items.at(-1) ?? null;
  const functionId = current?.businessFunctionId ?? null;
  // The functions and the teams are read only for a rule of one function. An empty id reads nothing.
  const functions = useBusinessFunctions(functionId ? companyId : "");
  const teams = useTeams(companyId, { enabled: functionId !== null });
  if (!current || slug === null) return { current, href: null };
  const anchor = `#rule-${current.id}`;
  if (functionId === null) return { current, href: `/c/${slug}/settings${anchor}` };
  const teamId = functions.data?.items.find((fn) => fn.id === functionId)?.teamId;
  const team = teams.data?.items.find((candidate) => candidate.id === teamId);
  return { current, href: team ? `${teamHref(slug, team.slug, "settings/rules")}${anchor}` : null };
}

/**
 * True when the person wrote the rule or accepted it. A standard guardrail and a catalog entry's rule are not the
 * person's words, so the card says "A rule". While the rule loads, the card says "A rule" too.
 */
export function isYours(rule: HoldingRule): boolean {
  return rule.current?.source === "person" || rule.current?.source === "proposed";
}

/** True when the newest row of the rule still holds the act, so a stop can drop it. True while the rule loads. */
export function stillHolds(rule: HoldingRule): boolean {
  return rule.current === null || (rule.current.status === "active" && rule.current.retiredAt === null && rule.current.effect === "hold");
}

/** What a yes with `allowTool` writes, as the server recorded it when the request opened. */
export interface ToolCallAnswers {
  /**
   * True when the tool's setting held the call: Ask me first. Then the card names the setting, and "Approve and
   * allow this tool" sets the tool to Allow for the call's team.
   */
  setting: boolean;
  /** True when the server said a yes can write the allow rules. An old payload has no word, so it is false. */
  canAllow: boolean;
  /**
   * True when the server cannot read which tools the call runs. Then the allow is one rule for every tool of the
   * connection, and the yes sends `allowConnection`.
   */
  everyTool: boolean;
  /** True when a tool setting asks about the call. Then only the setting can stop the asking. */
  settingAsks: boolean;
  /** How many tools the rules name, and how many rules the yes writes in all. */
  toolCount: number;
  ruleCount: number;
  /** Where the rules go: one function, each function of a team, or every team. */
  scope: "function" | "team" | "organization";
}

/**
 * What a person can answer on a held tool call. The server checks the allow when the request opens, with the same
 * check the yes runs, and the card reads its answer. A yes to a first use already stops the asking, so the card
 * offers no second answer that does the same.
 */
export function toolCallAnswers(payload: unknown, facts: Extract<HeldRequestFacts, { kind: "tool_call" }>, mayConfigure: boolean): ToolCallAnswers {
  const parsed = ApprovePayload.safeParse(payload);
  const call = parsed.success ? parsed.data.call : undefined;
  const ruleId = parsed.success ? parsed.data.ruleId : undefined;
  const toolCount = call?.allowToolCount ?? 0;
  const scope = call?.scopeKey?.startsWith("function:") ? "function" : call?.scopeKey?.startsWith("team:") ? "team" : "organization";
  // The tool's setting held the call. An allow writes a row for the call's team only. A call of no team gets none.
  if (facts.ruleAct === null && facts.setting !== undefined) {
    const canAllow = mayConfigure && facts.setting.permission === "ask" && call?.canAllow === true && toolCount > 0 && scope !== "organization";
    return { setting: true, canAllow, everyTool: false, settingAsks: false, toolCount, ruleCount: call?.allowRuleCount ?? toolCount, scope };
  }
  const settingAsks = facts.ruleAct === null || call?.ruleChangedDecision === false;
  // A yes with an allow writes a permission row, so it needs the role that changes Tools.
  const answerable = mayConfigure && !settingAsks && ruleId !== undefined && !facts.remembers;
  if (answerable && call?.canAllow === true && toolCount > 0) return { setting: false, canAllow: true, everyTool: false, settingAsks, toolCount, ruleCount: call.allowRuleCount ?? toolCount, scope };
  const everyTool = answerable && call?.canAllowConnection === true;
  return { setting: false, canAllow: everyTool, everyTool, settingAsks, toolCount: everyTool ? 1 : toolCount, ruleCount: everyTool ? (call?.allowConnectionRuleCount ?? 1) : (call?.allowRuleCount ?? toolCount), scope };
}

/** What a person can answer on a held tool call, with the person's role in this organization. */
export function useToolCallAnswers(payload: unknown, facts: HeldRequestFacts | null, companyId: string): ToolCallAnswers | null {
  const mayConfigure = useCan(companyId, "tools:configure");
  return facts?.kind === "tool_call" ? toolCallAnswers(payload, facts, mayConfigure) : null;
}

/** The team a held call works for, and its Tools page. Null until the card knows the team, or for a call of no team. */
function useCallTeam(companyId: string, scopeKey: string | null | undefined): { name: string; toolsHref: string } | null {
  const slug = useCompanyMaybe()?.slug ?? null;
  const functionId = scopeKey?.startsWith("function:") ? scopeKey.slice("function:".length) : null;
  const teamId = scopeKey?.startsWith("team:") ? scopeKey.slice("team:".length) : null;
  const functions = useBusinessFunctions(functionId ? companyId : "");
  const teams = useTeams(companyId, { enabled: functionId !== null || teamId !== null });
  const id = teamId ?? functions.data?.items.find((fn) => fn.id === functionId)?.teamId ?? null;
  const team = id ? teams.data?.items.find((candidate) => candidate.id === id) : undefined;
  if (!team || slug === null) return null;
  return { name: team.name, toolsHref: teamHref(slug, team.slug, "settings/tools") };
}

/**
 * Why a call waits when the tool's setting held it: the setting, where it came from, and where to change it. The
 * link opens the team's Tools page, or the organization's for a call of no team.
 */
function SettingWords({ facts, team, slug }: { facts: Extract<HeldRequestFacts, { kind: "tool_call" }>; team: { name: string; toolsHref: string } | null; slug: string | null }) {
  const t = useTranslations("interactions.held");
  const setting = facts.setting!;
  const { tool, where } = heldSettingWords(facts);
  const href = team?.toolsHref ?? (slug ? `/c/${slug}/settings/tools` : null);
  return (
    <>
      <p className="text-[13px] leading-[19px] text-foreground" data-testid="held-setting">
        {t(`setting.${setting.permission}`, { tool, where })}
      </p>
      <p className="text-[13px] leading-[19px] text-foreground">{setting.source === "person" ? t("setting.byPerson") : setting.source === "migration" ? t("setting.byMigration") : t("setting.byDefault", { effect: setting.effect ?? "other" })}</p>
      {href ? (
        <Link href={href} className="self-start text-[12px] text-primary hover:underline">
          {t("changeInTools")}
        </Link>
      ) : null}
    </>
  );
}

/** The words of "Approve and allow this tool": the call runs, and the tool is set to Allow for the call's team. */
function AllowSettingWords({ facts, answers, team }: { facts: Extract<HeldRequestFacts, { kind: "tool_call" }>; answers: ToolCallAnswers; team: { name: string } | null }) {
  const t = useTranslations("interactions.held");
  const { tool } = heldSettingWords(facts);
  return (
    <p className="text-[13px] leading-[19px] text-foreground" data-testid="held-allow">
      {t("allowSetting", { tool, count: answers.toolCount, team: team?.name ?? t("theTeam") })}
    </p>
  );
}

/** The words of "Approve and stop asking for this tool": the call runs, the rules Hindsight OS adds, and where they go. */
function AllowWords({ facts, answers, slug }: { facts: Extract<HeldRequestFacts, { kind: "tool_call" }>; answers: ToolCallAnswers; slug: string | null }) {
  const t = useTranslations("interactions.held");
  const where = { tool: facts.tool, connection: facts.connectionName, count: answers.ruleCount };
  // A team scope writes one rule for each function of the team. A call that runs several tools writes one for each tool.
  const lead = answers.everyTool
    ? t(answers.scope === "team" && answers.ruleCount > 1 ? "allowFunctionsConnection" : "allowConnection", where)
    : answers.scope === "team" && answers.ruleCount > answers.toolCount
      ? t(answers.toolCount > 1 ? "allowFunctionsTools" : facts.runsCode ? "allowFunctionsOneCode" : "allowFunctionsOne", where)
      : answers.toolCount > 1
        ? t("allowTools", where)
        : t(facts.runsCode ? "allowOneCode" : "allowOne", where);
  return (
    <p className="text-[13px] leading-[19px] text-foreground" data-testid="held-allow">
      {t(answers.everyTool ? "approveAllowConnection" : "approveAllow")} {lead}{" "}
      {answers.scope === "organization" ? (
        <>
          {t("allowWhereOrganization", { count: answers.ruleCount })}{" "}
          {slug ? (
            <Link href={`/c/${slug}/settings#rules`} className="text-primary hover:underline">
              {t("organizationRules")}
            </Link>
          ) : null}
        </>
      ) : (
        t("allowWhereTeam", { count: answers.ruleCount })
      )}
    </p>
  );
}

/**
 * The kind of rule that holds the act, the rule in the person's words, and a link to the rule. A rule whose words
 * give permission but that is saved as a hold gets a warning, because that is why the person is asked.
 */
function RuleWords({ act, text, href, yours, children }: { act: ActKind; text: string | null; href: string | null; yours: boolean; children?: React.ReactNode }) {
  const t = useTranslations("interactions.held");
  const permission = text !== null && readsAsPermission(text);
  return (
    <>
      <p className="text-[13px] leading-[19px] text-foreground" data-testid="held-rule-words">
        {t(`ruleKind.${act}` as "ruleKind.delete_outside", { owner: yours ? "yours" : "other" })}
        {text ? ` ${t("ruleQuote", { rule: text })}` : null}
      </p>
      {children}
      {permission ? (
        <div data-testid="held-permission-as-hold" className="flex flex-wrap items-center gap-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2">
          <p className="text-[12px] text-warning-text">{t("permissionAsHold")}</p>
          {href ? (
            <Link href={href} className="text-[12px] font-medium text-primary hover:underline">
              {t("fixRule")}
            </Link>
          ) : null}
        </div>
      ) : href ? (
        <Link href={href} className="self-start text-[12px] text-primary hover:underline">
          {t("seeRule")}
        </Link>
      ) : null}
    </>
  );
}

/** One heading of the card's sections. */
function Heading({ children }: { children: React.ReactNode }) {
  return <h4 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{children}</h4>;
}

/** Why a held request that is not a tool call or a hire waits: the rule that holds it. */
export function RuleSection({ act, text, href, yours }: { act: ActKind; text: string | null; href: string | null; yours: boolean }) {
  const t = useTranslations("interactions.held");
  return (
    <section className="flex flex-col gap-1.5" data-testid="held-rule">
      <Heading>{t("whyHeldHeading")}</Heading>
      <RuleWords act={act} text={text} href={href} yours={yours} />
    </section>
  );
}

/** The held acts whose card says what each answer does, with the 2 lines of each one. A goal has 2 pairs. */
const ACT_ANSWERS = {
  set_goal: ["approveNewGoal", "declineNewGoal"],
  change_goal: ["approveGoalChange", "declineGoalChange"],
  decide_goal: ["approveGoalEnd", "declineGoalEnd"],
  decide_hypothesis: ["approveHypothesis", "declineHypothesis"],
  change_pacing: ["approvePacing", "declinePacing"],
  schedule_work: ["approveSchedule", "declineSchedule"],
} as const;

/**
 * The 2 lines of a held act, or null for an act with none. A request for a new goal holds the ask that set the goal,
 * and that ask has no change. A request with changes only is a change of an active goal.
 */
function answerLinesOf(effect: RequestEffect): readonly [approve: string, decline: string] | null {
  if (effect.kind === "set_goal") return ACT_ANSWERS[effect.asks.some((ask) => ask.change === null) ? "set_goal" : "change_goal"];
  return effect.kind in ACT_ANSWERS ? ACT_ANSWERS[effect.kind as keyof typeof ACT_ANSWERS] : null;
}

/**
 * What each answer does to an act that a rule holds: a goal, a hypothesis, the pacing or the schedule.
 * Each line starts with the word on its button. The words of the server say only what the agents ask.
 *
 * An approve of the end of a goal or of a hypothesis writes the last ask, and the effect holds that ask. The line
 * gives the value of that ask. An approve of a goal, of the pacing or of the schedule writes every ask.
 */
export function ActAnswers({ effect }: { effect: RequestEffect }) {
  const t = useTranslations("interactions.held");
  const status = useTranslations("outcome.hypotheses.status");
  const lines = answerLinesOf(effect);
  if (!lines) return null;
  const written =
    effect.kind === "decide_goal" ? { status: effect.status } : effect.kind === "decide_hypothesis" ? { status: status(effect.change.status) } : {};
  return (
    <section className="flex flex-col gap-1.5" data-testid="held-answer">
      <Heading>{t("answerHeading")}</Heading>
      <p className="text-[13px] leading-[19px] text-foreground">{t(lines[0], written)}</p>
      <p className="text-[13px] leading-[19px] text-foreground">{t(lines[1])}</p>
    </section>
  );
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
export function HeldRequestBody({ interaction, facts, subject, agentName, companyId, rule, answers: given }: { interaction: TaskInteraction; facts: HeldRequestFacts; subject: ApprovalSubject | undefined; agentName: string | null; companyId: string; rule: HoldingRule; answers: ToolCallAnswers | null }) {
  const t = useTranslations("interactions.held");
  const slug = useCompanyMaybe()?.slug ?? null;
  const agent = agentName ?? t("anAgent");
  const thread = useThread(companyId, interaction.taskId);
  const comments = (thread.data?.items ?? []).flatMap((item) => (item.type === "comment" ? [item.comment] : []));
  const explanation = explanationOf(comments, interaction, facts.kind === "tool_call" ? facts.agentId : null);
  const act: ActKind | null = facts.kind === "hire" ? "hire_agent" : facts.ruleAct;
  const answers: ToolCallAnswers = given ?? { setting: false, canAllow: false, everyTool: false, settingAsks: false, toolCount: 0, ruleCount: 0, scope: "function" };
  const parsed = ApprovePayload.safeParse(interaction.payload);
  const team = useCallTeam(companyId, answers.setting && parsed.success ? parsed.data.call?.scopeKey : null);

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
        {facts.kind === "tool_call" && answers.setting ? (
          <SettingWords facts={facts} team={team} slug={slug} />
        ) : act ? (
          <RuleWords act={act} text={rule.current?.text ?? facts.ruleText} href={rule.href} yours={isYours(rule)}>
            {facts.kind === "tool_call" ? <p className="text-[13px] leading-[19px] text-foreground">{t(matchKey(facts))}</p> : null}
          </RuleWords>
        ) : facts.kind === "tool_call" ? (
          <p className="text-[13px] leading-[19px] text-foreground">{t(matchKey(facts))}</p>
        ) : null}
      </section>

      <section className="flex flex-col gap-1.5" data-testid="held-answer">
        <Heading>{t("answerHeading")}</Heading>
        {facts.kind === "tool_call" ? (
          <>
            <p className="text-[13px] leading-[19px] text-foreground">{t(facts.remembers ? "approveRemembers" : facts.ruleAct === "delete_outside" ? "approveOnce" : "approveOnceOnly")}</p>
            {answers.canAllow ? answers.setting ? <AllowSettingWords facts={facts} answers={answers} team={team} /> : <AllowWords facts={facts} answers={answers} slug={slug} /> : null}
            <p className="text-[13px] leading-[19px] text-foreground">{t("declineTool")}</p>
            {answers.settingAsks ? (
              <p className="text-[13px] leading-[19px] text-muted-foreground">
                {t("toolSettingAsks")}{" "}
                {slug ? (
                  <Link href={`/c/${slug}/settings/tools`} className="text-primary hover:underline">
                    {t("changeInTools")}
                  </Link>
                ) : null}
              </p>
            ) : null}
            {facts.riskLevel === "destructive" && !facts.runsCode ? <p className="text-[13px] font-medium leading-[19px] text-danger-text">{t("cannotUndo")}</p> : null}
          </>
        ) : (
          <>
            <p className="text-[13px] leading-[19px] text-foreground">{t("approveHire", { name: facts.name })}</p>
            <p className="text-[13px] leading-[19px] text-foreground">{t("declineHire", { name: facts.name })}</p>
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

/** Why this call matched the rule, as a message key. */
function matchKey(facts: Extract<HeldRequestFacts, { kind: "tool_call" }>): string {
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
