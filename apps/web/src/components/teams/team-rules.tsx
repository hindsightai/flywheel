"use client";

import { useEffect, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { SERVER_HELD_ACTS, readsAsPermission, toolDisplayName, type ActKind, type BusinessFunction, type Rule, type RuleCreateInput, type RuleSetting, type RuleTool, type ToolConnection } from "@hindsight-os/shared";
import { Badge, Button, Label, RadioGroup, RadioGroupItem, SectionLabel, Textarea, cn } from "@hindsight-os/ui";
import { useApiErrorMessage } from "@/lib/api/errors";
import { rulesQuery, useAcceptRule, useChangeRule, useCreateRule, useRemoveRule, useRuleHistory } from "@/lib/api/rules";
import { useSolution } from "@/lib/api/solutions";
import { fetchToolCatalog, useComposioToolkits, useToolApplications, useToolConnections } from "@/lib/api/tool-access";
import { queryKeys } from "@/lib/api/keys";
import { COMPOSIO, composioLabel, isComposioMeta, runsOtherTools, slugOf } from "@/components/teams/rule-tools";
import { formatDateTime, formatDay } from "@/lib/format";
import { useActorLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { Link } from "@/i18n/navigation";
import { AskOnce } from "@/components/teams/ask-once";
import { StopAskingConfirm, TrustOffer, useApprovedInARow } from "@/components/teams/stop-asking";

/**
 * The acts the server holds itself, from `SERVER_HELD_ACTS`. UX spec section 6 rule 5. The agents check every other
 * rule, and each review checks that they did.
 */
const SERVER_HOLDS: ReadonlySet<ActKind> = new Set<ActKind>(SERVER_HELD_ACTS);

/**
 * What the server does with a rule. `holds` stops the act until a person approves. `allows` lets the named tool run
 * without asking. `agents` is a rule the server cannot see: the agents check it.
 */
type RuleEffectShown = "holds" | "allows" | "agents";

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
  return all.filter((rule) => rule.status === "proposed" || hasOffer(rule)).length;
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
  // ask less. The offer sat at row 7 of 16, and an owner reading a list of guardrails scrolled past it.
  const proposals = shown.filter((rule) => rule.status === "proposed");
  const offers = shown.filter((rule) => rule.status !== "proposed" && hasOffer(rule));
  // The person reads first how many rules make the team ask, and can show only those, to remove them as trust grows.
  const [onlyAsking, setOnlyAsking] = useState(false);
  const asking = shown.filter((rule) => rule.status !== "proposed" && effectOf(rule) === "holds").length;
  const inForce = (rules: readonly Rule[]) => rules.filter((rule) => rule.status !== "proposed" && (!onlyAsking || effectOf(rule) === "holds"));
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
      {!isPending && !failed ? (
        <div data-testid="rules-asking" className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-4 py-2.5">
          <p className="text-[13px] font-medium text-foreground">{t("askingCount", { count: asking })}</p>
          {asking > 0 || onlyAsking ? (
            <button type="button" className="text-[12px] text-primary hover:underline" aria-pressed={onlyAsking} onClick={() => setOnlyAsking((only) => !only)}>
              {onlyAsking ? t("showEvery") : t("showOnlyAsking")}
            </button>
          ) : null}
        </div>
      ) : null}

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

/** A rule in force with an offer to ask less: the rule, then the offer and its answers. */
function OfferRow({ rule }: { rule: Rule }) {
  return (
    <div data-testid="rule-offer-row" className="border-t border-border py-3 first:border-t-0">
      <p className="text-[13.5px] font-semibold leading-snug text-foreground">{rule.text}</p>
      <TrustOffer className="mt-2" rule={rule} requestId={null} />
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
  const approvedInARow = useApprovedInARow();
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
  const [asking, setAsking] = useState<"remove" | "decline" | "stop" | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const stopOpener = useRef<HTMLButtonElement>(null);
  const changeOpener = useRef<HTMLButtonElement>(null);
  // The change form gives focus back to the row's Change link when it closes.
  const closeChange = () => {
    setChanging(null);
    requestAnimationFrame(() => changeOpener.current?.focus());
  };
  const keep = () => {
    const from = asking === "stop" ? stopOpener : opener;
    setAsking(null);
    // Focus goes back to the control that asked, so a keyboard user does not land at the top of the page.
    requestAnimationFrame(() => from.current?.focus());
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
          <ChangeRuleForm rule={rule} startAllow={changing === "allow"} onDone={closeChange} />
        ) : (
          <>
            <p className="text-[13.5px] font-semibold leading-snug text-foreground">{rule.text}</p>
            <p className="mt-1 text-[12px] leading-[17px] text-muted-foreground">
              {source} {isProposal && rule.reason ? `${rule.reason} ` : null}
              {details.join(" ")}
            </p>
            {effect === "holds" && !isProposal && rule.cleanInARow > 0 ? (
              <p data-testid="rule-clean-count" className="mt-0.5 text-[12px] leading-[17px] text-foreground">
                {approvedInARow(rule.cleanInARow)}
              </p>
            ) : null}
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
                {effect === "holds" && !changing ? (
                  <button ref={stopOpener} type="button" className="text-primary hover:underline" onClick={() => setAsking("stop")} aria-label={t("stopAskingLabel", { rule: rule.text })}>
                    {t("stopAsking")}
                  </button>
                ) : null}
                {changing ? null : (
                  <button ref={changeOpener} type="button" className="text-primary hover:underline" onClick={() => setChanging("as-is")} aria-label={t("changeLabel", { rule: rule.text })}>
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
      {asking === "stop" ? (
        // The same stop as on a held request's card: the rule goes, and what it holds now goes ahead. The confirm counts it.
        <StopAskingConfirm className="sm:col-span-2" companyId={company.id} ruleId={rule.id} requestId={null} onStopped={() => setAsking(null)} onKeep={keep} />
      ) : asking ? (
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
 * The tool an allow rule lets through: the application, the tool and the connection. The tool has the name the picker
 * gives it: its catalog title, or a Composio slug as the card names it. The server cannot read what a call does, so
 * the row says that the agents obey the rest of the sentence. A rule that names a Composio tool that runs other tools
 * matches no call, so the row warns.
 */
function AllowedTool({ tool }: { tool: RuleTool }) {
  const company = useCompany();
  const t = useTranslations("rules");
  const applications = useToolApplications(company.id);
  const connections = useToolConnections(company.id);
  const composio = tool.applicationKey === COMPOSIO;
  const named = tool.connectionId !== null && tool.toolName !== null ? tool.connectionId : null;
  const catalog = useToolCatalogOf(company.id, composio ? null : named);
  const toolkits = useComposioToolkits(company.id, composio ? named : null);
  const application = applications.data?.find((candidate) => candidate.key === tool.applicationKey)?.name ?? tool.applicationKey;
  const toolName =
    tool.toolName === null
      ? t("everyTool")
      : composio
        ? (composioLabel(tool.toolName, toolkits.data ?? []) ?? (isComposioMeta(tool.toolName) ? toolDisplayName(tool.toolName) : tool.toolName))
        : (catalog.data?.find((entry) => entry.toolName === tool.toolName)?.title ?? tool.toolName);
  const connection = tool.connectionId === null ? null : (connections.data?.find((candidate) => candidate.id === tool.connectionId)?.name ?? null);
  return (
    <div data-testid="allowed-tool" className="mt-1 flex flex-col gap-0.5 text-[12px] leading-[17px]">
      <p className="text-foreground">
        {tool.connectionId === null ? t("toolOnEvery", { application, tool: toolName }) : t("toolOn", { application, tool: toolName, connection: connection ?? t("oneConnection") })}
      </p>
      {composio && tool.toolName !== null && runsOtherTools(tool.toolName) ? <p className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-warning-text">{t("runsOtherTools")}</p> : null}
      <p className="text-muted-foreground">{t("cannotReadCode")}</p>
    </div>
  );
}

/** The catalog of one connection, or nothing while no connection is named. */
function useToolCatalogOf(companyId: string, connectionId: string | null) {
  return useQuery({ queryKey: queryKeys.toolCatalog(companyId, connectionId ?? ""), queryFn: ({ signal }) => fetchToolCatalog(companyId, connectionId ?? "", signal), enabled: connectionId !== null });
}

/** True when the server offers to change this rule: to stop asking, to hold a sample, or to allow a tool. */
function hasOffer(rule: Pick<Rule, "offers">): boolean {
  return rule.offers.length > 0;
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

/**
 * What the person chooses a rule does. `agents` is guidance: a hold the server does not stop. A new guidance rule has
 * no act. A rule the server wrote may keep an act the agents check, and the change form keeps that act.
 */
type EffectChoice = "hold" | "allow" | "agents";
const EFFECT_CHOICES: readonly EffectChoice[] = ["hold", "allow", "agents"];
/** The tool select's value for every tool of the connection. A tool name is never "*". */
const EVERY_TOOL = "*";
/** The tool select's value that opens the slug field of a Composio connection. A tool name never starts with "+". */
const WRITE_SLUG = "+slug";
/** The connection select's value for an allow rule that the server wrote for every connection of the application. */
const EVERY_CONNECTION = "*";

/** What the effect fields hold while the person writes. An empty string is a select with nothing chosen. */
interface EffectDraft {
  choice: EffectChoice | null;
  act: ActKind | "";
  connectionId: string;
  toolName: string;
  /** The Composio tool slug the person writes, when the tool select says to write one. */
  slug: string;
}

const EMPTY_DRAFT: EffectDraft = { choice: null, act: "", connectionId: "", toolName: "", slug: "" };

/** The draft a rule starts its change form with. `startAllow` opens it with allow chosen and no tool yet. */
function draftOf(rule: Rule, startAllow: boolean): EffectDraft {
  if (startAllow && rule.effect !== "allow") return { ...EMPTY_DRAFT, choice: "allow" };
  if (rule.effect === "allow") return { ...EMPTY_DRAFT, choice: "allow", connectionId: rule.tool?.connectionId ?? EVERY_CONNECTION, toolName: rule.tool?.toolName ?? EVERY_TOOL };
  return { ...EMPTY_DRAFT, choice: effectOf(rule) === "holds" ? "hold" : "agents", act: rule.act ?? "" };
}

/** The tool name the draft names: a tool, every tool (null), or undefined while it names none. */
function toolNameOf(draft: EffectDraft): string | null | undefined {
  if (draft.toolName === EVERY_TOOL) return null;
  if (draft.toolName === WRITE_SLUG) return slugOf(draft.slug) ?? undefined;
  return draft.toolName === "" ? undefined : draft.toolName;
}

/**
 * Why the draft cannot be saved yet, as a message key, or null when it can. The keys come in the order of the form:
 * what the rule does, its fields, then the sentence.
 */
function missingOf(draft: EffectDraft, text: string): MissingKey | null {
  if (draft.choice === null) return "missing.choice";
  if (draft.choice === "hold" && draft.act === "") return "missing.act";
  if (draft.choice === "allow") {
    if (draft.connectionId === "") return "missing.connection";
    if (draft.toolName === "") return "missing.tool";
    if (toolNameOf(draft) === undefined) return "missing.slug";
  }
  if (text.trim() === "") return "missing.text";
  return null;
}
type MissingKey = "missing.text" | "missing.choice" | "missing.act" | "missing.connection" | "missing.tool" | "missing.slug";

/** The field each missing part names, after the form's id base. Save moves focus there. */
const FIELD_OF: Record<MissingKey, string> = {
  "missing.choice": "effect-hold",
  "missing.act": "act",
  "missing.connection": "connection",
  "missing.tool": "tool",
  "missing.slug": "slug",
  "missing.text": "text",
};

/** Moves focus to the field that a missing part names. */
function focusMissing(idBase: string, missing: MissingKey) {
  document.getElementById(`${idBase}-${FIELD_OF[missing]}`)?.focus();
}

/** The fields a draft sends, or null when the draft is not complete. A rule for the agents is a hold the server does not stop. */
function effectBody(draft: EffectDraft, connections: readonly ToolConnection[], keep: RuleTool | null): Pick<RuleCreateInput, "effect" | "act" | "tool"> | null {
  if (missingOf(draft, "-") !== null) return null;
  if (draft.choice === "hold" || draft.choice === "agents") return { effect: "hold", act: draft.act === "" ? null : draft.act };
  const connectionId = draft.connectionId === EVERY_CONNECTION ? null : draft.connectionId;
  const applicationKey = connectionId === null ? keep?.applicationKey : connections.find((candidate) => candidate.id === connectionId)?.applicationKey;
  const toolName = toolNameOf(draft);
  if (!applicationKey || toolName === undefined) return null;
  return { effect: "allow", act: null, tool: { applicationKey, connectionId, toolName } };
}

/**
 * What the rule does, as three cards: ask the person first, let one tool run without asking, or guidance the agents
 * follow. Each card says in one line what Hindsight OS does. Each choice then shows only the fields it needs. "Ask me
 * first" lists only the acts Hindsight OS stops. Guidance needs no field: the sentence is the whole rule.
 */
function EffectFields({
  idBase,
  draft,
  onChange,
  connections,
  connectionsRead,
  keep,
  applicationName,
  focusOnOpen = false,
}: {
  idBase: string;
  draft: EffectDraft;
  onChange: (draft: EffectDraft) => void;
  connections: readonly ToolConnection[];
  /** True once the list of connections is read, so "no tool is connected" never shows while it loads. */
  connectionsRead: boolean;
  keep: RuleTool | null;
  /** The name of the rule's own application, for a rule the server wrote for every connection. */
  applicationName: string | null;
  /** The change form moves focus to the chosen answer when it opens, so a keyboard user starts inside the form. */
  focusOnOpen?: boolean;
}) {
  const t = useTranslations("rules");
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusOnOpen) return;
    const radios = group.current?.querySelectorAll<HTMLButtonElement>("[role='radio']");
    const checked = group.current?.querySelector<HTMLButtonElement>("[role='radio'][aria-checked='true']");
    (checked ?? radios?.[0])?.focus();
  }, [focusOnOpen]);
  const connection = connections.find((candidate) => candidate.id === draft.connectionId) ?? null;
  return (
    <>
      <div className="flex flex-col gap-2">
        <Label id={`${idBase}-effect`}>{t("effectLabel")}</Label>
        <RadioGroup
          ref={group}
          aria-labelledby={`${idBase}-effect`}
          className="gap-2 sm:grid-cols-3"
          value={draft.choice ?? ""}
          onValueChange={(value) => onChange({ ...draft, choice: EFFECT_CHOICES.find((choice) => choice === value) ?? null, act: "" })}
        >
          {EFFECT_CHOICES.map((choice) => {
            const id = `${idBase}-effect-${choice}`;
            return (
              // The card is the radio's label, so a click anywhere on it chooses it. The radio's name is the title alone.
              <label
                key={choice}
                htmlFor={id}
                className="flex cursor-pointer items-start gap-2.5 rounded-[10px] border border-border bg-background p-3 transition-colors hover:border-muted-foreground/40 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background has-[[data-state=checked]]:border-primary/50 has-[[data-state=checked]]:bg-primary/5"
              >
                <RadioGroupItem id={id} value={choice} aria-labelledby={`${id}-title`} aria-describedby={`${id}-line`} className="mt-0.5 focus-visible:ring-0 focus-visible:ring-offset-0" />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span id={`${id}-title`} className="text-[13px] font-medium leading-[19px] text-foreground">
                    {t(`effect.${choice}`)}
                  </span>
                  <span id={`${id}-line`} className="text-[12px] leading-[17px] text-muted-foreground">
                    {t(`effectLine.${choice}`)}
                  </span>
                </span>
              </label>
            );
          })}
        </RadioGroup>
      </div>

      {draft.choice === "hold" ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idBase}-act`}>{t("actLabel")}</Label>
          <select id={`${idBase}-act`} className={cn(fieldClass, "w-fit max-w-full")} value={draft.act} onChange={(event) => onChange({ ...draft, act: event.target.value as ActKind | "" })}>
            <option value="" disabled>
              {t("chooseAct")}
            </option>
            {SERVER_HELD_ACTS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`act.${kind}`)}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {draft.choice === "allow" ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idBase}-connection`}>{t("connectionLabel")}</Label>
            <select id={`${idBase}-connection`} className={cn(fieldClass, "w-fit max-w-full")} value={draft.connectionId} onChange={(event) => onChange({ ...draft, connectionId: event.target.value, toolName: "", slug: "" })}>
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
          </div>
          {draft.connectionId === EVERY_CONNECTION ? (
            <ToolSelect idBase={idBase} options={keep?.toolName ? [{ value: keep.toolName, label: keep.toolName }] : []} draft={draft} onChange={onChange} canWriteSlug={false} />
          ) : connection ? (
            <ConnectionToolSelect idBase={idBase} connection={connection} draft={draft} onChange={onChange} />
          ) : null}
          {draft.toolName === EVERY_TOOL ? (
            <p className="text-[12px] text-warning-text">
              {connection ? t("everyToolWarning", { connection: connection.name }) : t("everyToolEveryConnectionWarning", { application: applicationName ?? keep?.applicationKey ?? "" })}
            </p>
          ) : null}
          <p className="text-[12px] text-muted-foreground">{t("cannotReadCode")}</p>
        </div>
      ) : null}
    </>
  );
}

/**
 * The tool options of one connection, read from its catalog, with the name the picker gives each. A Composio
 * connection lists no meta-tool. The rule's own tool stays in the list when the catalog no longer lists it.
 */
function useToolOptions(connection: ToolConnection | null, current: string) {
  const company = useCompany();
  const catalog = useToolCatalogOf(company.id, connection?.id ?? null);
  const composio = connection?.applicationKey === COMPOSIO;
  const toolkits = useComposioToolkits(company.id, composio && connection ? connection.id : null);
  const entries = (catalog.data ?? []).filter((entry) => entry.status === "active" && !(composio && isComposioMeta(entry.toolName)));
  const known = toolkits.data ?? [];
  const options = entries.map((entry) => ({ value: entry.toolName, label: composio ? (composioLabel(entry.toolName, known) ?? entry.toolName) : (entry.title ?? entry.toolName) }));
  if (current !== "" && current !== EVERY_TOOL && current !== WRITE_SLUG && !options.some((option) => option.value === current)) {
    options.unshift({ value: current, label: composio ? (composioLabel(current, known) ?? current) : current });
  }
  return { options, known, composio };
}

/** The first letter in lower case, so a label such as "A merge of a pull request" reads inside a sentence. */
const lowerFirst = (words: string) => words.charAt(0).toLowerCase() + words.slice(1);

/**
 * The sentence the add form writes from the person's choice: from the act for "Ask me first", from the tool and the
 * connection for "Let the team do it". Guidance gets no sentence. The sentence is empty while a field is not chosen.
 */
function useWrittenText(draft: EffectDraft, connections: readonly ToolConnection[]): string {
  const t = useTranslations("rules");
  const connection = draft.choice === "allow" ? (connections.find((candidate) => candidate.id === draft.connectionId) ?? null) : null;
  const tools = useToolOptions(connection, draft.toolName);
  if (draft.choice === "hold") return draft.act === "" ? "" : t("written.hold", { act: lowerFirst(t(`act.${draft.act}`)) });
  if (connection === null) return "";
  if (draft.toolName === EVERY_TOOL) return t("written.allowEvery", { connection: connection.name });
  const toolName = toolNameOf(draft);
  if (!toolName) return "";
  const label = draft.toolName === WRITE_SLUG ? (composioLabel(toolName, tools.known) ?? toolName) : (tools.options.find((option) => option.value === toolName)?.label ?? toolName);
  return t("written.allow", { tool: label, connection: connection.name });
}

/**
 * The rule's sentence. `written` is true while the sentence is the one Hindsight OS wrote, so the field says so. A
 * sentence that gives permission under "Ask me first" gets a hint.
 */
function RuleSentence({ id, text, onChange, choice, written }: { id: string; text: string; onChange: (text: string) => void; choice: EffectChoice | null; written: boolean }) {
  const t = useTranslations("rules");
  const permission = choice === "hold" && readsAsPermission(text);
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{t("ruleText")}</Label>
      <Textarea id={id} value={text} onChange={(event) => onChange(event.target.value)} rows={2} aria-describedby={written ? `${id}-written` : undefined} />
      {written ? (
        <p id={`${id}-written`} className="text-[12px] text-muted-foreground">
          {t("writtenHint")}
        </p>
      ) : null}
      {permission ? <p className="text-[12px] text-warning-text">{t("permissionHint")}</p> : null}
    </div>
  );
}

/**
 * The tools of one connection, read from its catalog. A Composio connection lists no meta-tool. The server matches a
 * run of Composio tools by the tools it runs, so the person names those tools, or writes the slug of one.
 */
function ConnectionToolSelect({ idBase, connection, draft, onChange }: { idBase: string; connection: ToolConnection; draft: EffectDraft; onChange: (draft: EffectDraft) => void }) {
  const t = useTranslations("rules");
  const { options, known, composio } = useToolOptions(connection, draft.toolName);
  const slug = slugOf(draft.slug);
  const slugLabel = slug ? composioLabel(slug, known) : null;
  const connected = known.filter((toolkit) => toolkit.connected).map((toolkit) => toolkit.name);
  return (
    <>
      <ToolSelect idBase={idBase} options={options} draft={draft} onChange={onChange} canWriteSlug={composio} />
      {composio && draft.toolName === WRITE_SLUG ? (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${idBase}-slug`}>{t("slugLabel")}</Label>
          <input id={`${idBase}-slug`} className={cn(fieldClass, "w-full max-w-sm font-mono")} value={draft.slug} onChange={(event) => onChange({ ...draft, slug: event.target.value })} />
          <p className="text-[12px] text-muted-foreground">
            {t("slugHint")} {connected.length > 0 ? t("slugToolkits", { toolkits: new Intl.ListFormat("en", { type: "conjunction" }).format(connected) }) : t("slugNoToolkits")}
          </p>
          {slug && slugLabel ? <p className="text-[12px] text-foreground">{t("slugReadsAs", { label: slugLabel })}</p> : null}
          {slug && !slugLabel ? <p className="text-[12px] text-warning-text">{t("slugNoToolkit")}</p> : null}
        </div>
      ) : null}
    </>
  );
}

/** The tool select. "Every tool of this connection" comes last, because it is the widest choice. */
function ToolSelect({ idBase, options, draft, onChange, canWriteSlug }: { idBase: string; options: readonly { value: string; label: string }[]; draft: EffectDraft; onChange: (draft: EffectDraft) => void; canWriteSlug: boolean }) {
  const t = useTranslations("rules");
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`${idBase}-tool`}>{t("toolLabel")}</Label>
      <select id={`${idBase}-tool`} className={cn(fieldClass, "w-fit max-w-full")} value={draft.toolName} onChange={(event) => onChange({ ...draft, toolName: event.target.value })}>
        <option value="" disabled>
          {t("chooseTool")}
        </option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
        {canWriteSlug ? <option value={WRITE_SLUG}>{t("writeSlug")}</option> : null}
        <option value={EVERY_TOOL}>{t("everyToolOf")}</option>
      </select>
    </div>
  );
}

/** True when two tools name the same application, connection and tool. */
const sameTool = (a: RuleTool | null, b: RuleTool | null) => (a === null || b === null ? a === b : a.applicationKey === b.applicationKey && a.connectionId === b.connectionId && a.toolName === b.toolName);

/**
 * Why Save did not save, in words, linked to the button. It shows only after the person tries to save, and it goes
 * away when nothing is missing. Before the first try, the form shows no instruction the person did not ask for.
 */
function SaveReason({ id, missing }: { id: string; missing: MissingKey | null }) {
  const t = useTranslations("rules");
  return (
    <div aria-live="polite">
      {missing === null ? null : (
        <p id={id} className="text-[12px] text-danger-text">
          {t(missing)}
        </p>
      )}
    </div>
  );
}

/** The form's Save and Cancel, with the reason Save did not save once the person has tried. */
function FormButtons({ reasonId, shown, pending, onCancel }: { reasonId: string; shown: MissingKey | null; pending: boolean; onCancel: () => void }) {
  const t = useTranslations("rules");
  return (
    <div className="flex flex-col gap-2">
      <SaveReason id={reasonId} missing={shown} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending} aria-describedby={shown !== null ? reasonId : undefined}>
          {t("save")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}

/**
 * The person changes what the rule does and the sentence, and may say why. The sentence is the person's own, so the
 * form never writes over it. The server refuses a change that changes nothing. A change of what the rule does sends
 * the effect, the act and the tool together, so the row stays whole.
 */
function ChangeRuleForm({ rule, startAllow, onDone }: { rule: Rule; startAllow: boolean; onDone: () => void }) {
  const company = useCompany();
  const t = useTranslations("rules");
  const change = useChangeRule(company.id);
  const connections = useToolConnections(company.id);
  const applications = useToolApplications(company.id);
  const errorMessage = useApiErrorMessage();
  const [text, setText] = useState(rule.text);
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState<EffectDraft>(() => draftOf(rule, startAllow));
  const [tried, setTried] = useState(false);
  const idBase = `rule-${rule.id}`;
  const reasonId = `${idBase}-reason`;
  const reasonOffId = `${idBase}-save-reason`;
  const effect = effectBody(draft, connections.data ?? [], rule.tool);
  const missing = missingOf(draft, text) ?? (effect === null ? "missing.tool" : null);
  // Only a new effect, act or tool goes in the change. The server keeps every field left out.
  const effectChanged = effect !== null && (effect.effect !== rule.effect || (effect.act ?? null) !== rule.act || !sameTool(effect.tool ?? null, rule.tool));
  // A setting tunes how one act is held. A new act starts with no setting.
  const actChanged = effect !== null && (effect.act ?? null) !== rule.act;
  const applicationName = rule.tool ? (applications.data?.find((candidate) => candidate.key === rule.tool?.applicationKey)?.name ?? null) : null;
  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (missing !== null || effect === null) {
          setTried(true);
          if (missing !== null) focusMissing(idBase, missing);
          return;
        }
        change.mutate(
          {
            ruleId: rule.id,
            change: { text, reason: reason.trim() === "" ? null : reason, ...(effectChanged ? { ...effect, tool: effect.tool ?? null, ...(actChanged ? { setting: null } : {}) } : {}) },
          },
          { onSuccess: onDone },
        );
      }}
    >
      <EffectFields idBase={idBase} draft={draft} onChange={setDraft} connections={connections.data ?? []} connectionsRead={connections.isSuccess} keep={rule.tool} applicationName={applicationName} focusOnOpen />
      <RuleSentence id={`${idBase}-text`} text={text} onChange={setText} choice={draft.choice} written={false} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={reasonId}>{t("why")}</Label>
        <input id={reasonId} className={fieldClass} value={reason} onChange={(event) => setReason(event.target.value)} />
      </div>
      {change.error ? (
        <p role="alert" className="text-[12px] text-danger-text">
          {errorMessage(change.error)}
        </p>
      ) : null}
      <FormButtons reasonId={reasonOffId} shown={tried ? missing : null} pending={change.isPending} onCancel={onDone} />
    </form>
  );
}

/**
 * The person adds a rule. The person first chooses what the rule does, then the fields that choice needs, then the
 * sentence. For "Ask me first" and "Let the team do it", Hindsight OS writes the sentence from the fields until the
 * person types in it. After that, the sentence is the person's and the form never writes over it. No choice is made
 * for the person. A team with one business function names it. Only two or more need a select.
 */
function AddRuleForm({ functions, onDone }: { functions: readonly BusinessFunction[]; onDone: () => void }) {
  const company = useCompany();
  const t = useTranslations("rules");
  const create = useCreateRule(company.id);
  const connections = useToolConnections(company.id);
  const errorMessage = useApiErrorMessage();
  const idBase = "new-rule";
  // Null while the person has not typed in the sentence. Then the form shows the sentence it writes.
  const [typed, setTyped] = useState<string | null>(null);
  const [scope, setScope] = useState<string>(functions[0]?.id ?? EVERY_TEAM);
  const [draft, setDraft] = useState<EffectDraft>(EMPTY_DRAFT);
  const [tried, setTried] = useState(false);
  const written = useWrittenText(draft, connections.data ?? []);
  const text = typed ?? written;
  const effect = effectBody(draft, connections.data ?? [], null);
  const missing = missingOf(draft, text) ?? (effect === null ? "missing.tool" : null);
  return (
    <form
      data-testid="add-rule"
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (missing !== null || effect === null) {
          setTried(true);
          if (missing !== null) focusMissing(idBase, missing);
          return;
        }
        create.mutate({ text, businessFunctionId: scope === EVERY_TEAM ? null : scope, ...effect }, { onSuccess: onDone });
      }}
    >
      <EffectFields idBase={idBase} draft={draft} onChange={setDraft} connections={connections.data ?? []} connectionsRead={connections.isSuccess} keep={null} applicationName={null} />
      {draft.choice === null ? null : <RuleSentence id={`${idBase}-text`} text={text} onChange={setTyped} choice={draft.choice} written={typed === null && written !== ""} />}
      <div className="flex flex-col gap-1.5">
        {functions.length > 1 ? (
          <>
            <Label htmlFor={`${idBase}-scope`}>{t("appliesToLabel")}</Label>
            <select id={`${idBase}-scope`} className={cn(fieldClass, "w-fit max-w-full")} value={scope} onChange={(event) => setScope(event.target.value)}>
              {functions.map((fn) => (
                <option key={fn.id} value={fn.id}>
                  {fn.name}
                </option>
              ))}
            </select>
          </>
        ) : (
          // One answer needs no question. A team's page adds to its one function, the organization's page to every team.
          <>
            <Label id={`${idBase}-scope-label`}>{t("appliesToLabel")}</Label>
            <p className="text-[13px] text-foreground">{functions[0]?.name ?? t("everyTeam")}</p>
          </>
        )}
      </div>
      {create.error ? (
        <p role="alert" className="text-[12px] text-danger-text">
          {errorMessage(create.error)}
        </p>
      ) : null}
      <FormButtons reasonId={`${idBase}-save-reason`} shown={tried ? missing : null} pending={create.isPending} onCancel={onDone} />
    </form>
  );
}
