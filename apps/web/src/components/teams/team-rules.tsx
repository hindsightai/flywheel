"use client";

import { useEffect, useRef, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ACT_KINDS, SERVER_HELD_ACTS, readsAsPermission, type ActKind, type BusinessFunction, type Rule, type RuleCreateInput, type RuleSetting, type RuleTool, type ToolCatalogEntry, type ToolConnection } from "@hindsight-os/shared";
import { Badge, Button, Label, RadioGroup, RadioGroupItem, SectionLabel, Textarea, cn } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { rulesQuery, useAcceptRule, useChangeRule, useCreateRule, useDeclineRuleOffer, useRemoveRule, useRuleHistory, useTakeRuleOffer } from "@/lib/api/rules";
import { useSolution } from "@/lib/api/solutions";
import { useToolApplications, useToolCatalog, useToolConnections } from "@/lib/api/tool-access";
import { formatDateTime, formatDay } from "@/lib/format";
import { useActorLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { Link } from "@/i18n/navigation";
import { AskOnce } from "@/components/teams/ask-once";

/**
 * The acts the server holds itself, from `SERVER_HELD_ACTS`. UX spec section 6 rule 5. The agents check every other
 * rule, and each review checks that they did.
 */
const SERVER_HOLDS: ReadonlySet<ActKind> = new Set<ActKind>(SERVER_HELD_ACTS);

/**
 * What the server does with a rule. `holds` stops the act until a person approves. `allows` lets the named tool run
 * without asking. `agents` is a rule the server cannot see: the agents check it.
 */
export type RuleEffectShown = "holds" | "allows" | "agents";

export function effectOf(rule: Pick<Rule, "act" | "effect">): RuleEffectShown {
  if (rule.effect === "allow") return "allows";
  return rule.act !== null && SERVER_HOLDS.has(rule.act) ? "holds" : "agents";
}

/** The badge words for each effect, in the `rules` messages. */
export const EFFECT_WORDS = { holds: "serverHolds", allows: "serverAllows", agents: "agentsCheck" } as const;

/** Every team, as the add form names it. The API takes null. */
const EVERY_TEAM = "";

type T = ReturnType<typeof useTranslations<"rules">>;

/** A rule's setting, in words. One sentence per part. */
export function settingWords(t: T, setting: RuleSetting | null): string[] {
  if (!setting) return [];
  const words: string[] = [];
  if (setting.publishAfterHours !== undefined) words.push(t("setting.publishAfterHours", { hours: setting.publishAfterHours }));
  if (setting.sampleOneIn !== undefined) words.push(t("setting.sampleOneIn", { count: setting.sampleOneIn }));
  if (setting.recipientsOver !== undefined) words.push(t("setting.recipientsOver", { count: setting.recipientsOver }));
  return words;
}

/** How many rules of these functions wait on the person: proposals and offers. The settings menu shows the count. */
export function useWaitingRuleCount(functions: readonly BusinessFunction[]): number {
  const company = useCompany();
  const lists = useQueries({ queries: functions.map((fn) => rulesQuery(company.id, fn.id)) });
  const all = uniqueById(lists.flatMap((list) => list.data?.items ?? []).filter((rule) => rule.businessFunctionId !== null));
  return all.filter((rule) => rule.status === "proposed" || rule.offer).length;
}

/**
 * A team's rules, as UX spec section 5.9 block 1 and the mock (`steady-state.html#rules`) draw them, or the
 * organization's own rules, which hold for every team.
 *
 * On a team's page the list is that team's: one list per business function. The organization's rules show there
 * read-only, with a link to the organization settings, where they are changed. A team page used to offer
 * "Every team" in its add form, so a person on one team changed the rules of every other team without being told.
 * Only the person adds, changes or removes a rule. An agent proposes one, and it waits here.
 */
export function TeamRules({ functions, scope: where = "team" }: { functions: readonly BusinessFunction[]; scope?: "team" | "organization" }) {
  const company = useCompany();
  const t = useTranslations("rules");
  const [adding, setAdding] = useState(false);
  // A list with a function also holds the rules for every team. With no function, one list reads them all.
  const scopes = functions.length > 0 ? functions.map((fn) => fn.id) : [null];
  const lists = useQueries({ queries: scopes.map((scope) => rulesQuery(company.id, scope)) });
  const isPending = lists.some((list) => list.isPending);
  const failed = lists.find((list) => list.error)?.error ?? null;
  const all = lists.flatMap((list) => list.data?.items ?? []);
  const everyTeam = uniqueById(all.filter((rule) => rule.businessFunctionId === null));
  const ofFunction = (fn: BusinessFunction) => all.filter((rule) => rule.businessFunctionId === fn.id);
  const organization = where === "organization";
  const shown = organization ? everyTeam : functions.flatMap(ofFunction);
  const proposed = shown.filter((rule) => rule.status === "proposed").length;
  // What waits on the person comes first, apart from the rules in force: a rule an agent proposed, and an offer to
  // hold less often. The offer sat at row 7 of 16, and an owner reading a list of guardrails scrolled past it.
  const proposals = shown.filter((rule) => rule.status === "proposed");
  const offers = shown.filter((rule) => rule.status !== "proposed" && rule.offer);
  const inForce = (rules: readonly Rule[]) => rules.filter((rule) => rule.status !== "proposed");
  const errorMessage = useApiErrorMessage();

  return (
    <section id="rules" className="flex scroll-mt-4 flex-col gap-4" data-testid="team-rules">
      <SectionLabel
        count={shown.length}
        action={
          <Button size="sm" onClick={() => setAdding(true)} disabled={adding}>
            {t("add")}
          </Button>
        }
      >
        {t(organization ? "titleOrganization" : "title")}
      </SectionLabel>
      <p className="-mt-2 text-[12px] text-muted-foreground">{t("summary", { rules: shown.length - proposed, proposed })}</p>

      {adding ? <AddRuleForm functions={organization ? [] : functions} onDone={() => setAdding(false)} /> : null}

      {isPending ? <p className="text-[13px] text-muted-foreground">{t("loading")}</p> : null}
      {failed ? (
        <p role="alert" className="text-[13px] text-danger-text">
          {errorMessage(failed)}
        </p>
      ) : null}

      {!isPending && !failed && (proposals.length > 0 || offers.length > 0) ? (
        <div className="flex flex-col gap-2" data-testid="rules-waiting">
          <h3 className="text-[13px] font-semibold text-foreground">{t("waitingTitle", { count: proposals.length + offers.length })}</h3>
          <div className="rounded-lg border border-primary/30 bg-card px-4">
            {proposals.map((rule) => (
              <RuleRow key={rule.id} rule={rule} fn={functions.find((candidate) => candidate.id === rule.businessFunctionId) ?? null} />
            ))}
            {offers.map((rule) => (
              <OfferRow key={rule.id} rule={rule} />
            ))}
          </div>
        </div>
      ) : null}

      {!isPending && !failed ? (
        organization ? (
          <RuleList rules={inForce(everyTeam)} functions={[]} />
        ) : (
          functions.map((fn) => <FunctionRules key={fn.id} fn={fn} rules={inForce(ofFunction(fn))} functions={functions} />)
        )
      ) : null}

      {/* The organization's rules hold here too. They are read here and changed in the organization settings. */}
      {!organization && !isPending && !failed && everyTeam.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3" data-testid="organization-rules">
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-foreground">{t("fromOrganization", { count: everyTeam.length })}</p>
            <p className="text-[12px] text-muted-foreground">{everyTeam.map((rule) => rule.text).join(" · ")}</p>
          </div>
          <Link href={`/c/${company.slug}/settings#rules`} className="shrink-0 text-[13px] text-primary hover:underline">
            {t("changeInOrganization")}
          </Link>
        </div>
      ) : null}

      <p className="text-[12px] leading-[17px] text-muted-foreground">{t("note")}</p>
    </section>
  );
}

function uniqueById(rules: Rule[]): Rule[] {
  const seen = new Set<string>();
  return rules.filter((rule) => (seen.has(rule.id) ? false : (seen.add(rule.id), true)));
}

/**
 * One function's rules in force, every one of them shown: the rules written for this function first, then the
 * standard guardrails every function starts with, as their own group. The guardrails repeat in each function, so the
 * group says what they are instead of each row saying where it came from.
 */
function FunctionRules({ fn, rules, functions }: { fn: BusinessFunction; rules: readonly Rule[]; functions: readonly BusinessFunction[] }) {
  const t = useTranslations("rules");
  const guardrails = rules.filter((rule) => rule.source === "guardrail");
  const own = rules.filter((rule) => rule.source !== "guardrail");
  return (
    <div className="flex flex-col gap-2" data-testid="function-rules">
      <h3 className="text-[13px] font-semibold text-foreground">{fn.name}</h3>
      <RuleList rules={own} functions={functions} />
      {guardrails.length > 0 ? (
        <>
          <h4 className="mt-1 text-[12px] font-medium text-muted-foreground">{t("standardGuardrails", { count: guardrails.length })}</h4>
          <RuleList rules={guardrails} functions={functions} />
        </>
      ) : null}
    </div>
  );
}

/** A rule in force with an offer to hold less often: the rule, then the offer and its two answers. */
function OfferRow({ rule }: { rule: Rule }) {
  return (
    <div data-testid="rule-offer-row" className="border-t border-border py-3 first:border-t-0">
      <p className="text-[13.5px] font-semibold leading-snug text-foreground">{rule.text}</p>
      {rule.offer ? <RuleOffer rule={rule} offer={rule.offer} /> : null}
    </div>
  );
}

function RuleList({ rules, functions }: { rules: readonly Rule[]; functions: readonly BusinessFunction[] }) {
  const t = useTranslations("rules");
  return (
    <div className="rounded-lg border border-border bg-card px-4">
      {rules.length === 0 ? <p className="py-3 text-[13px] text-muted-foreground">{t("none")}</p> : null}
      {rules.map((rule) => (
        <RuleRow key={rule.id} rule={rule} fn={functions.find((candidate) => candidate.id === rule.businessFunctionId) ?? null} />
      ))}
    </div>
  );
}

/** One rule: the sentence, where it came from, what holds it, and what the person can do with it. */
function RuleRow({ rule, fn }: { rule: Rule; fn: BusinessFunction | null }) {
  const company = useCompany();
  const t = useTranslations("rules");
  const actorLabel = useActorLabel(company.id);
  const solution = useSolution(rule.source === "entry" ? (fn?.solutionKey ?? null) : null);
  // The change form opens as the rule is, or with allow chosen when the person takes the fix for a permission saved as a hold.
  const [changing, setChanging] = useState<"as-is" | "allow" | null>(null);
  const effect = effectOf(rule);
  // A rule the server holds that reads as a permission asks the person before an act the sentence lets the team do.
  const permissionAsHold = effect === "holds" && readsAsPermission(rule.text);
  const [history, setHistory] = useState(false);
  const remove = useRemoveRule(company.id);
  const accept = useAcceptRule(company.id);
  const isProposal = rule.status === "proposed";
  const date = formatDay(rule.createdAt);
  // A held request links to its rule's row by its id. The rules load after the page, so the row scrolls itself into view.
  const anchor = `rule-${rule.id}`;
  const row = useRef<HTMLDivElement>(null);
  const [linked, setLinked] = useState(false);
  useEffect(() => {
    if (window.location.hash !== `#${anchor}`) return;
    setLinked(true);
    row.current?.scrollIntoView?.({ block: "center" });
  }, [anchor]);

  const source = isProposal
    ? t("source.proposal", { agent: actorLabel(rule.createdBy) ?? t("anAgent"), date })
    : rule.source === "entry"
      ? solution.data
        ? t("source.entry", { entry: solution.data.identity.name, date })
        : t("source.entryUnnamed", { date })
      : rule.source === "guardrail"
        ? t("source.guardrail", { date })
        : rule.source === "proposed"
          ? t("source.accepted", { date })
          : t("source.person", { date });
  // A rule sits under its function's heading, or under the organization's, so the row does not repeat where it applies.
  const details = settingWords(t, rule.setting);
  // Removing or declining a rule changes what the agents may do, so each asks once, on the row. Both went at one click.
  const [asking, setAsking] = useState<"remove" | "decline" | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const keep = () => {
    setAsking(null);
    // Focus goes back to the control that asked, so a keyboard user does not land at the top of the page.
    requestAnimationFrame(() => opener.current?.focus());
  };

  return (
    <div ref={row} id={anchor} data-testid="rule" data-linked={linked || undefined} className={cn("grid scroll-mt-4 gap-x-4 gap-y-2 border-t border-border py-3 first:border-t-0 sm:grid-cols-[1fr_auto]", (isProposal || linked) && "-mx-4 px-4", isProposal && "bg-primary/5", linked && !isProposal && "bg-warning/10")}>
      <div className="min-w-0">
        {isProposal ? (
          <Badge variant="warning" className="mb-1.5">
            {t("proposed")}
          </Badge>
        ) : null}
        {changing ? (
          <ChangeRuleForm rule={rule} startAllow={changing === "allow"} onDone={() => setChanging(null)} />
        ) : (
          <>
            <p className="text-[13.5px] font-semibold leading-snug text-foreground">{rule.text}</p>
            <p className="mt-1 text-[12px] leading-[17px] text-muted-foreground">
              {source} {isProposal && rule.reason ? `${rule.reason} ` : null}
              {details.join(" ")}
            </p>
            {effect === "allows" && rule.tool ? <AllowedTool tool={rule.tool} /> : null}
            {permissionAsHold ? (
              <div data-testid="permission-as-hold" className="mt-2 flex flex-wrap items-center gap-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2">
                <p className="text-[12px] text-warning-text">{t("permissionAsHold")}</p>
                {isProposal ? null : (
                  <Button size="sm" variant="outline" onClick={() => setChanging("allow")}>
                    {t("changeToAllow")}
                  </Button>
                )}
              </div>
            ) : null}
          </>
        )}
        {history ? <RuleHistory rule={rule} /> : null}
      </div>
      <div className="flex flex-row flex-wrap items-start gap-2 sm:flex-col sm:items-end">
        {isProposal ? (
          <div className="flex gap-2">
            <Button size="sm" onClick={() => accept.mutate(rule.id)} disabled={accept.isPending}>
              {t("accept")}
            </Button>
            <Button ref={opener} size="sm" variant="outline" onClick={() => setAsking("decline")} disabled={asking !== null} aria-label={t("declineLabel", { rule: rule.text })}>
              {t("decline")}
            </Button>
          </div>
        ) : (
          <>
            <Badge variant={effect === "holds" ? "default" : effect === "allows" ? "success" : "neutral"}>{t(EFFECT_WORDS[effect])}</Badge>
            {asking ? null : (
              <div className="flex gap-3 text-[12px]">
                {changing ? null : (
                  <button type="button" className="text-primary hover:underline" onClick={() => setChanging("as-is")} aria-label={t("changeLabel", { rule: rule.text })}>
                    {t("change")}
                  </button>
                )}
                <button ref={opener} type="button" className="text-primary hover:underline" onClick={() => setAsking("remove")} aria-label={t("removeLabel", { rule: rule.text })}>
                  {t("remove")}
                </button>
                <button type="button" className="text-primary hover:underline" aria-expanded={history} onClick={() => setHistory((open) => !open)} aria-label={t("historyLabel", { rule: rule.text })}>
                  {t("history")}
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {/* The question takes the full width of the row. Beside the rule it squeezed the rule's sentence to one word a line. */}
      {asking ? (
        <AskOnce
          className="sm:col-span-2"
          question={asking === "decline" ? t("declineAsk") : t(effect === "holds" ? "removeAskHeld" : effect === "allows" ? "removeAskAllowed" : "removeAsk")}
          act={t(asking)}
          keep={t("keep")}
          danger
          pending={remove.isPending}
          onAct={() => remove.mutate(rule.id)}
          onKeep={keep}
        />
      ) : null}
    </div>
  );
}

/**
 * The tool an allow rule lets through: the application, the tool and the connection. The server cannot read what a
 * call does, so the row says that the agents obey the rest of the sentence.
 */
function AllowedTool({ tool }: { tool: RuleTool }) {
  const company = useCompany();
  const t = useTranslations("rules");
  const applications = useToolApplications(company.id);
  const connections = useToolConnections(company.id);
  const application = applications.data?.find((candidate) => candidate.key === tool.applicationKey)?.name ?? tool.applicationKey;
  const toolName = tool.toolName ?? t("everyTool");
  const connection = tool.connectionId === null ? null : (connections.data?.find((candidate) => candidate.id === tool.connectionId)?.name ?? null);
  return (
    <div data-testid="allowed-tool" className="mt-1 flex flex-col gap-0.5 text-[12px] leading-[17px]">
      <p className="text-foreground">
        {tool.connectionId === null ? t("toolOnEvery", { application, tool: toolName }) : t("toolOn", { application, tool: toolName, connection: connection ?? t("oneConnection") })}
      </p>
      <p className="text-muted-foreground">{t("cannotReadCode")}</p>
    </div>
  );
}

/** The product offers to hold a sample after a run of clean approvals. Nothing changes until the person says yes. */
function RuleOffer({ rule, offer }: { rule: Rule; offer: RuleSetting }) {
  const company = useCompany();
  const t = useTranslations("rules");
  const take = useTakeRuleOffer(company.id);
  const decline = useDeclineRuleOffer(company.id);
  const sentence = offer.sampleOneIn !== undefined ? t("offer.sample", { clean: rule.cleanInARow, count: offer.sampleOneIn }) : t("offer.other", { clean: rule.cleanInARow, setting: settingWords(t, offer).join(" ") });
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  // Accept lets work go out without the person. It says what changes before it changes it.
  if (asking) {
    return (
      <AskOnce
        className="mt-2"
        question={offer.sampleOneIn !== undefined ? t("offer.askSample", { count: offer.sampleOneIn, rest: offer.sampleOneIn - 1 }) : t("offer.askOther", { setting: settingWords(t, offer).join(" ") })}
        act={t("accept")}
        keep={t("offer.keepAsIs")}
        pending={take.isPending}
        onAct={() => take.mutate({ ruleId: rule.id, setting: offer })}
        onKeep={() => {
          setAsking(false);
          requestAnimationFrame(() => opener.current?.focus());
        }}
      />
    );
  }
  return (
    <div data-testid="rule-offer" className="mt-2 flex flex-wrap items-center gap-3 rounded-md border border-primary/20 bg-primary/5 px-3 py-2">
      <p className="text-[12px] text-foreground">{sentence}</p>
      <div className="flex gap-2">
        <Button ref={opener} size="sm" onClick={() => setAsking(true)} disabled={take.isPending || decline.isPending}>
          {t("accept")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => decline.mutate(rule.id)} disabled={take.isPending || decline.isPending}>
          {t("offer.no")}
        </Button>
      </div>
    </div>
  );
}

/** The earlier versions of one rule, newest first: who wrote each, when, and why. */
function RuleHistory({ rule }: { rule: Rule }) {
  const company = useCompany();
  const t = useTranslations("rules");
  const actorLabel = useActorLabel(company.id);
  const history = useRuleHistory(company.id, rule.id);
  const errorMessage = useApiErrorMessage();
  const earlier = (history.data?.items ?? []).filter((row) => row.id !== rule.id).reverse();
  return (
    <div data-testid="rule-history" className="mt-3 border-t border-border pt-2">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{t("history")}</div>
      {history.isPending ? <p className="py-1 text-[12px] text-muted-foreground">{t("loading")}</p> : null}
      {history.error ? (
        <p role="alert" className="py-1 text-[12px] text-danger-text">
          {errorMessage(history.error)}
        </p>
      ) : null}
      {history.data && earlier.length === 0 ? <p className="py-1 text-[12px] text-muted-foreground">{t("noEarlier")}</p> : null}
      <ul>
        {earlier.map((row) => (
          <li key={row.id} className="flex items-start justify-between gap-3 border-t border-border py-2 first:border-t-0">
            <div className="min-w-0">
              <div className="text-[12.5px] text-foreground">{row.text}</div>
              <div className="text-[12px] text-muted-foreground">
                {row.status === "dropped" ? `${t("wasRemoved")} ` : null}
                {row.reason ? t("reason", { reason: row.reason }) : t("noReason")}
              </div>
            </div>
            <div className="shrink-0 text-right text-[12px] text-muted-foreground">
              <b className="block font-semibold text-foreground">{actorLabel(row.createdBy) ?? t("anAgent")}</b>
              {formatDateTime(row.createdAt)}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

const fieldClass = "w-full rounded-md border border-border bg-background px-2 py-1 text-[13px]";

/** What the person chooses a rule does. `agents` is a hold with no act: the server holds nothing for it. */
type EffectChoice = "hold" | "allow" | "agents";
const EFFECT_CHOICES: readonly EffectChoice[] = ["hold", "allow", "agents"];
/** The tool select's value for every tool of the connection. A tool name is never "*". */
const EVERY_TOOL = "*";
/** The connection select's value for an allow rule that the server wrote for every connection of the application. */
const EVERY_CONNECTION = "*";

/** What the effect fields hold while the person writes. An empty string is a select with nothing chosen. */
interface EffectDraft {
  choice: EffectChoice | null;
  act: ActKind | "";
  connectionId: string;
  toolName: string;
}

/** The draft a rule starts its change form with. `startAllow` opens it with allow chosen and no tool yet. */
function draftOf(rule: Rule, startAllow: boolean): EffectDraft {
  if (startAllow && rule.effect !== "allow") return { choice: "allow", act: "", connectionId: "", toolName: "" };
  if (rule.effect === "allow") return { choice: "allow", act: "", connectionId: rule.tool?.connectionId ?? EVERY_CONNECTION, toolName: rule.tool?.toolName ?? EVERY_TOOL };
  return { choice: rule.act === null ? "agents" : "hold", act: rule.act ?? "", connectionId: "", toolName: "" };
}

/** True when the draft names everything its choice needs. */
function draftComplete(draft: EffectDraft): boolean {
  if (draft.choice === "hold") return draft.act !== "";
  if (draft.choice === "allow") return draft.connectionId !== "" && draft.toolName !== "";
  return draft.choice === "agents";
}

/** The fields a draft sends, or null when the draft is not complete. A rule for the agents is a hold with no act. */
function effectBody(draft: EffectDraft, connections: readonly ToolConnection[], keep: RuleTool | null): Pick<RuleCreateInput, "effect" | "act" | "tool"> | null {
  if (!draftComplete(draft)) return null;
  if (draft.choice === "hold") return { effect: "hold", act: draft.act === "" ? null : draft.act };
  if (draft.choice === "agents") return { effect: "hold", act: null };
  const connectionId = draft.connectionId === EVERY_CONNECTION ? null : draft.connectionId;
  const applicationKey = connectionId === null ? keep?.applicationKey : connections.find((candidate) => candidate.id === connectionId)?.applicationKey;
  if (!applicationKey) return null;
  return { effect: "allow", act: null, tool: { applicationKey, connectionId, toolName: draft.toolName === EVERY_TOOL ? null : draft.toolName } };
}

/**
 * What the rule does: ask the person first, let one tool run without asking, or leave the rule to the agents. Each
 * choice shows only the fields it needs. A sentence that gives permission under "Ask me first" gets a hint.
 */
function EffectFields({
  idBase,
  text,
  draft,
  onChange,
  connections,
  connectionsRead,
  keep,
}: {
  idBase: string;
  text: string;
  draft: EffectDraft;
  onChange: (draft: EffectDraft) => void;
  connections: readonly ToolConnection[];
  /** True once the list of connections is read, so "no tool is connected" never shows while it loads. */
  connectionsRead: boolean;
  keep: RuleTool | null;
}) {
  const t = useTranslations("rules");
  const connection = connections.find((candidate) => candidate.id === draft.connectionId) ?? null;
  return (
    <div className="flex flex-col gap-2">
      <Label id={`${idBase}-effect`}>{t("effectLabel")}</Label>
      <RadioGroup aria-labelledby={`${idBase}-effect`} value={draft.choice ?? ""} onValueChange={(value) => onChange({ ...draft, choice: EFFECT_CHOICES.find((choice) => choice === value) ?? null })}>
        {EFFECT_CHOICES.map((choice) => (
          <div key={choice} className="flex items-center gap-2">
            <RadioGroupItem id={`${idBase}-effect-${choice}`} value={choice} />
            <Label htmlFor={`${idBase}-effect-${choice}`} className="text-[13px] font-normal">
              {t(`effect.${choice}`)}
            </Label>
          </div>
        ))}
      </RadioGroup>

      {draft.choice === "hold" ? (
        <>
          {readsAsPermission(text) ? <p className="text-[12px] text-warning-text">{t("permissionHint")}</p> : null}
          <Label htmlFor={`${idBase}-act`}>{t("actLabel")}</Label>
          <select id={`${idBase}-act`} className={cn(fieldClass, "w-fit")} value={draft.act} onChange={(event) => onChange({ ...draft, act: event.target.value as ActKind | "" })}>
            <option value="" disabled>
              {t("chooseAct")}
            </option>
            {ACT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`act.${kind}`)}
              </option>
            ))}
          </select>
        </>
      ) : null}

      {draft.choice === "allow" ? (
        <>
          <Label htmlFor={`${idBase}-connection`}>{t("connectionLabel")}</Label>
          <select id={`${idBase}-connection`} className={cn(fieldClass, "w-fit")} value={draft.connectionId} onChange={(event) => onChange({ ...draft, connectionId: event.target.value, toolName: "" })}>
            <option value="" disabled>
              {t("chooseConnection")}
            </option>
            {keep && keep.connectionId === null ? <option value={EVERY_CONNECTION}>{t("everyConnection")}</option> : null}
            {connections.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.name}
              </option>
            ))}
          </select>
          {connectionsRead && connections.length === 0 ? <p className="text-[12px] text-muted-foreground">{t("noConnections")}</p> : null}
          {draft.connectionId === EVERY_CONNECTION ? (
            <ToolSelect idBase={idBase} entries={[]} draft={draft} onChange={onChange} extra={keep?.toolName ?? null} />
          ) : connection ? (
            <ConnectionToolSelect idBase={idBase} connection={connection} draft={draft} onChange={onChange} />
          ) : null}
          {draft.toolName === EVERY_TOOL ? <p className="text-[12px] text-warning-text">{t("everyToolWarning", { connection: connection?.name ?? t("everyConnection") })}</p> : null}
          <p className="text-[12px] text-muted-foreground">{t("cannotReadCode")}</p>
        </>
      ) : null}
    </div>
  );
}

/** The tools of one connection, read from its catalog. */
function ConnectionToolSelect({ idBase, connection, draft, onChange }: { idBase: string; connection: ToolConnection; draft: EffectDraft; onChange: (draft: EffectDraft) => void }) {
  const company = useCompany();
  const catalog = useToolCatalog(company.id, connection.id);
  const entries = (catalog.data ?? []).filter((entry) => entry.status === "active");
  return <ToolSelect idBase={idBase} entries={entries} draft={draft} onChange={onChange} extra={draft.toolName !== "" && draft.toolName !== EVERY_TOOL && !entries.some((entry) => entry.toolName === draft.toolName) ? draft.toolName : null} />;
}

/** The tool select. "Every tool of this connection" comes last, because it is the widest choice. */
function ToolSelect({ idBase, entries, draft, onChange, extra }: { idBase: string; entries: readonly ToolCatalogEntry[]; draft: EffectDraft; onChange: (draft: EffectDraft) => void; extra: string | null }) {
  const t = useTranslations("rules");
  return (
    <>
      <Label htmlFor={`${idBase}-tool`}>{t("toolLabel")}</Label>
      <select id={`${idBase}-tool`} className={cn(fieldClass, "w-fit")} value={draft.toolName} onChange={(event) => onChange({ ...draft, toolName: event.target.value })}>
        <option value="" disabled>
          {t("chooseTool")}
        </option>
        {/* The rule's own tool, when the catalog no longer lists it, so a change keeps it. */}
        {extra ? <option value={extra}>{extra}</option> : null}
        {entries.map((entry) => (
          <option key={entry.id} value={entry.toolName}>
            {entry.title ?? entry.toolName}
          </option>
        ))}
        <option value={EVERY_TOOL}>{t("everyToolOf")}</option>
      </select>
    </>
  );
}

/** True when two tools name the same application, connection and tool. */
const sameTool = (a: RuleTool | null, b: RuleTool | null) => (a === null || b === null ? a === b : a.applicationKey === b.applicationKey && a.connectionId === b.connectionId && a.toolName === b.toolName);

/**
 * The person changes the sentence and what the rule does, and may say why. The server refuses a change that changes
 * nothing. A change of what the rule does sends the effect, the act and the tool together, so the row stays whole.
 */
function ChangeRuleForm({ rule, startAllow, onDone }: { rule: Rule; startAllow: boolean; onDone: () => void }) {
  const company = useCompany();
  const t = useTranslations("rules");
  const change = useChangeRule(company.id);
  const connections = useToolConnections(company.id);
  const errorMessage = useApiErrorMessage();
  const [text, setText] = useState(rule.text);
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState<EffectDraft>(() => draftOf(rule, startAllow));
  const textId = `rule-text-${rule.id}`;
  const reasonId = `rule-reason-${rule.id}`;
  const effect = effectBody(draft, connections.data ?? [], rule.tool);
  // Only a new effect, act or tool goes in the change. The server keeps every field left out.
  const effectChanged = effect !== null && (effect.effect !== rule.effect || (effect.act ?? null) !== rule.act || !sameTool(effect.tool ?? null, rule.tool));
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (effect === null) return;
        change.mutate(
          {
            ruleId: rule.id,
            // An allow rule holds no act, so it keeps no setting. A rule for the agents holds nothing to tune.
            change: { text, reason: reason.trim() === "" ? null : reason, ...(effectChanged ? { ...effect, tool: effect.tool ?? null, ...(effect.act === null ? { setting: null } : {}) } : {}) },
          },
          { onSuccess: onDone },
        );
      }}
    >
      <Label htmlFor={textId}>{t("ruleText")}</Label>
      <Textarea id={textId} value={text} onChange={(event) => setText(event.target.value)} rows={2} />
      <EffectFields idBase={`rule-${rule.id}`} text={text} draft={draft} onChange={setDraft} connections={connections.data ?? []} connectionsRead={connections.isSuccess} keep={rule.tool} />
      <Label htmlFor={reasonId}>{t("why")}</Label>
      <input id={reasonId} className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)} />
      {change.error ? (
        <p role="alert" className="text-[12px] text-danger-text">
          {errorMessage(change.error)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={change.isPending || text.trim() === "" || effect === null}>
          {t("save")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

/** The person writes a rule: the sentence, where it applies, and what it does. No choice is made for the person. */
function AddRuleForm({ functions, onDone }: { functions: readonly BusinessFunction[]; onDone: () => void }) {
  const company = useCompany();
  const t = useTranslations("rules");
  const create = useCreateRule(company.id);
  const connections = useToolConnections(company.id);
  const errorMessage = useApiErrorMessage();
  const [text, setText] = useState("");
  const [scope, setScope] = useState<string>(functions[0]?.id ?? EVERY_TEAM);
  const [draft, setDraft] = useState<EffectDraft>({ choice: null, act: "", connectionId: "", toolName: "" });
  const effect = effectBody(draft, connections.data ?? [], null);
  return (
    <form
      data-testid="add-rule"
      className="flex flex-col gap-2 rounded-lg border border-border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (effect === null) return;
        create.mutate({ text, businessFunctionId: scope === EVERY_TEAM ? null : scope, ...effect }, { onSuccess: onDone });
      }}
    >
      <Label htmlFor="new-rule-text">{t("ruleText")}</Label>
      <Textarea id="new-rule-text" value={text} onChange={(event) => setText(event.target.value)} rows={2} />
      <Label htmlFor="new-rule-scope">{t("appliesToLabel")}</Label>
      <select id="new-rule-scope" className={cn(fieldClass, "w-fit")} value={scope} onChange={(event) => setScope(event.target.value)}>
        {functions.map((fn) => (
          <option key={fn.id} value={fn.id}>
            {fn.name}
          </option>
        ))}
        {/* A team's page adds to its functions only. The organization settings, with no function, add for every team. */}
        {functions.length === 0 ? <option value={EVERY_TEAM}>{t("everyTeam")}</option> : null}
      </select>
      <EffectFields idBase="new-rule" text={text} draft={draft} onChange={setDraft} connections={connections.data ?? []} connectionsRead={connections.isSuccess} keep={null} />
      {create.error ? (
        <p role="alert" className="text-[12px] text-danger-text">
          {errorMessage(create.error)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={create.isPending || text.trim() === "" || effect === null}>
          {t("save")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
