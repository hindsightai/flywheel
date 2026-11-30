"use client";

import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import type { TaskWorkProduct, WaitingQuestion, WaitingRule, WaitingSignIn } from "@hindsight-os/shared";
import { Badge, cn, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgentLabel } from "@/components/actor-chip";
import { useCompany } from "@/components/company-context";
import { reviewHref } from "@/components/nav-items";
import { TypeChip } from "@/components/work-products/part-of-chip";
import { heldTitle } from "@/lib/held-request";
import { AgentAvatar } from "@/components/agent-character/agent-avatar";
import { TrustOffer } from "@/components/teams/stop-asking";

/**
 * Where a request opens.
 *
 * A preview or a deliverable opens the review page, with the decision in view. A request to read a document opens its
 * task with the document expanded. Any other request opens its task, and the task page opens on the form.
 */
export const waitingHref = (slug: string, request: Pick<WaitingQuestion, "id" | "taskIdentifier" | "reads" | "documentId">): string => {
  if (request.reads === "deliverable") return reviewHref(slug, request.taskIdentifier, request.id);
  const task = `/c/${slug}/tasks/${request.taskIdentifier}`;
  return request.documentId ? `${task}?document=${request.documentId}` : task;
};

/** The words of the button that opens a request. They say what the person does there. */
export const waitingActionKey = (request: Pick<WaitingQuestion, "kind" | "reads">) => (request.reads ?? (request.kind === "approve" ? "approve" : request.kind));

/** An agent can write a title in Markdown over several lines. A heading takes the first line, with no marks. */
export const requestLine = (title: string): string =>
  (title.split("\n").find((line) => line.trim() !== "") ?? title)
    .replace(/^[#>\s]+/u, "")
    .replace(/\*\*|`/gu, "")
    .trim();

/** A request title can end with its task's key: "Send out the article: WORKPR-28". A person reads a name there. */
export const withoutTaskKey = (title: string, taskIdentifier: string, name: string): string =>
  title.endsWith(`: ${taskIdentifier}`) ? `${title.slice(0, -taskIdentifier.length)}${name}` : title;

/**
 * What a row says about a request: the title, the line under it, and whether the title names the work.
 *
 * A held tool call or a held hire reads from its payload: "Editor wants to run code in Composio". The line under it
 * is the agent's reason. Its task exists only for the request, so the task's name says nothing new.
 *
 * A deliverable to review on a step of a work product says what the person does and names the work product:
 * "Review the article: Ford Model T". The button says the same verb. A title never shows a task key.
 */
export function useWaitingWords(
  request: Pick<WaitingQuestion, "title" | "taskTitle" | "taskIdentifier" | "held" | "agentName" | "reads">,
  agentName: string | null,
  workProduct: TaskWorkProduct | null = null,
): { title: string; line: string | null; namesWork: boolean } {
  const t = useTranslations("interactions.held");
  const tw = useTranslations("waiting");
  if (request.held) return { title: heldTitle(t, request.held, agentName ?? request.agentName), line: request.held.reason, namesWork: false };
  if (request.reads === "deliverable" && workProduct) return { title: tw("reviewWork", { type: workProduct.typeLabel.toLowerCase(), title: workProduct.title }), line: request.taskTitle, namesWork: true };
  const title = requestLine(request.title);
  const named = withoutTaskKey(title, request.taskIdentifier, workProduct?.title ?? request.taskTitle);
  return { title: named, line: request.taskTitle, namesWork: named !== title };
}

/** The words of the button that opens a request. A deliverable of a work product names its type: "Review the article". */
export function waitingAction(tw: ReturnType<typeof useTranslations<"waiting">>, request: Pick<WaitingQuestion, "kind" | "reads">, workProduct: TaskWorkProduct | null): string {
  if (request.reads === "deliverable" && workProduct) return tw("action.deliverableOf", { type: workProduct.typeLabel.toLowerCase() });
  return tw(`action.${waitingActionKey(request)}`);
}

/** The verb label of a request, as the mock draws it: APPROVE or ANSWER. */
export function VerbLabel({ verb }: { verb: WaitingQuestion["verb"] }) {
  const t = useTranslations("waiting");
  return (
    <Badge
      data-testid="waiting-verb"
      variant={verb === "approve" ? "success" : "default"}
      className="shrink-0 uppercase tracking-[0.09em]"
    >
      {verb === "approve" ? t("verbApprove") : t("verbAnswer")}
    </Badge>
  );
}

/**
 * One request that waits on you, as one row.
 *
 * UX spec section 5.4: the row carries the verb, the task, the function and the age. The row leads with what the
 * person must do, in the request's own title. The task or the work product follows. The whole row opens the place
 * where the person decides, and the row's last line says what they do there.
 *
 * `oldest` marks the request that waited longest.
 */
export function WaitingCard({
  slug,
  request,
  functionName,
  className,
  oldest = false,
  workProduct = null,
}: {
  slug: string;
  request: WaitingQuestion;
  functionName: string | null;
  className?: string;
  oldest?: boolean;
  /** The work product the request's task is a step of. Null for a one-off task. */
  workProduct?: TaskWorkProduct | null;
}) {
  const t = useTranslations("waiting");
  const label = useAgentLabel(useCompany().id);
  const agentName = request.agentId
    ? label({ id: request.agentId, name: request.agentName })
    : null;
  const words = useWaitingWords(request, agentName, workProduct);
  return (
    <article
      data-testid="waiting-card"
      data-verb={request.verb}
      className={cn(
        "relative flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3 transition-colors hover:border-foreground/30",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="line-clamp-2 min-w-0 break-words text-[13px] font-medium text-foreground">
          {/* The link covers the row, so one press anywhere on it opens the place to decide. */}
          <Link href={waitingHref(slug, request)} className="after:absolute after:inset-0 hover:underline">
            {words.title}
          </Link>
        </h3>
        <VerbLabel verb={request.verb} />
      </div>
      {/* The title names the work product when it is the thing to review, so the line does not repeat it. */}
      {(workProduct || words.line) && !words.namesWork ? (
        <p data-testid="waiting-task" className="min-w-0 truncate text-[12.5px] text-foreground">
          {workProduct ? workProduct.title : words.line}
        </p>
      ) : null}
      {workProduct ? (
        <p data-testid="waiting-work-product" className="flex min-w-0 items-center gap-2 text-[12px] text-muted-foreground">
          <TypeChip label={workProduct.typeLabel} />
          <span className="truncate">
            {workProduct.stageName ? `${t("inStage", { stage: workProduct.stageName })} · ` : null}
            {agentName ?? t("anAgent")} · <RelativeTime at={request.since} prefix={t("waiting")} />
          </span>
        </p>
      ) : (
        <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
          {request.agentId && agentName ? <AgentAvatar id={request.agentId} name={agentName} size="xs" /> : null}
          <span className="min-w-0">
            {agentName ?? t("anAgent")} · {functionName ?? t("noFunction")} · {request.taskIdentifier} · <RelativeTime at={request.since} prefix={t("waiting")} />
          </span>
        </p>
      )}
      <p data-testid="waiting-action" className="flex items-center gap-1 text-[12px] font-medium text-primary">
        {waitingAction(t, request, workProduct)}
        <ArrowRight aria-hidden className="size-3" />
      </p>
      {oldest ? <OldestMark /> : null}
    </article>
  );
}

/**
 * Where a waiting rule is decided: its row on the team's rules screen, or on the organization's for a rule for every
 * team. An offer opens at its own row.
 */
export function waitingRuleHref(slug: string, rule: Pick<WaitingRule, "id" | "teamSlug" | "businessFunctionId" | "offers">): string {
  const anchor = rule.offers.length > 0 ? `#rule-${rule.id}` : "";
  if (rule.teamSlug) return `/c/${slug}/teams/${rule.teamSlug}/settings/rules${anchor}`;
  return rule.offers.length > 0 && rule.businessFunctionId === null ? `/c/${slug}/settings${anchor}` : `/c/${slug}/teams`;
}

/**
 * Part E3: a rule in force that offers to ask less. The person takes the offer here, with the same answers as on the
 * rules screen and on the card of a held request.
 */
function WaitingOfferCard({ slug, rule, functionName }: { slug: string; rule: WaitingRule; functionName: string | null }) {
  const t = useTranslations("waiting");
  return (
    <article data-testid="waiting-offer" className="flex min-w-0 flex-col gap-2 rounded-lg border border-primary/30 bg-card p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="line-clamp-3 min-w-0 break-words text-[13px] font-medium text-foreground">{rule.text}</p>
        <Badge variant="default" className="shrink-0">
          {t("verbOffer")}
        </Badge>
      </div>
      <p className="truncate text-[12px] text-muted-foreground">
        {functionName ?? t("noFunction")} · <RelativeTime at={rule.since} /> ·{" "}
        <Link href={waitingRuleHref(slug, rule)} className="text-primary hover:underline">
          {t("seeRule")}
        </Link>
      </p>
      <TrustOffer rule={rule} requestId={null} />
    </article>
  );
}

/** Where a sign-in is answered: its row on the Connectors page, with the ways to connect and the decline. */
export const waitingSignInHref = (slug: string, signIn: Pick<WaitingSignIn, "id">): string => `/c/${slug}/connectors#access-request-${signIn.id}`;

/**
 * One sign-in that waits for you. An agent asked for an account and waits for it. The whole row opens its row on
 * the Connectors page, where the person signs in or declines.
 */
export function WaitingSignInCard({ slug, signIn, functionName, oldest = false }: { slug: string; signIn: WaitingSignIn; functionName: string | null; oldest?: boolean }) {
  const t = useTranslations("waiting");
  const label = useAgentLabel(useCompany().id);
  const agentName = signIn.agentId ? label({ id: signIn.agentId, name: signIn.agentName }) : null;
  return (
    <article data-testid="waiting-sign-in" className="relative flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-3 transition-colors hover:border-foreground/30">
      <div className="flex items-start justify-between gap-2">
        <h3 className="line-clamp-2 min-w-0 break-words text-[13px] font-medium text-foreground">
          <Link href={waitingSignInHref(slug, signIn)} className="after:absolute after:inset-0 hover:underline">
            {t("signInTitle", { account: signIn.account })}
          </Link>
        </h3>
        <Badge variant="default" className="shrink-0 uppercase tracking-[0.09em]">
          {t("verbSignIn")}
        </Badge>
      </div>
      <p className="line-clamp-2 break-words text-[12.5px] text-foreground">{signIn.purpose}</p>
      {signIn.seenInBrowser ? <p className="line-clamp-3 break-words text-[12.5px] text-foreground">{t("signInSeen", { seen: signIn.seenInBrowser })}</p> : null}
      <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
        {signIn.agentId && agentName ? <AgentAvatar id={signIn.agentId} name={agentName} size="xs" /> : null}
        <span className="min-w-0">
          {agentName ?? t("anAgent")} · {functionName ?? t("noFunction")} · <RelativeTime at={signIn.since} prefix={t("waiting")} />
        </span>
      </p>
      <p data-testid="waiting-action" className="flex items-center gap-1 text-[12px] font-medium text-primary">
        {t("signInAction")}
        <ArrowRight aria-hidden className="size-3" />
      </p>
      {oldest ? <OldestMark /> : null}
    </article>
  );
}

/**
 * One rule that waits for you: a rule an agent proposed, or a rule in force that offers to ask less.
 *
 * Task 2.5: the lead proposes rules from the setup answers. Only the person makes a proposal a rule. The card shows the
 * rule, the agent's reason and who proposed it. The person accepts or removes it in the Rules block of the team's
 * settings page, so the card links there.
 */
export function WaitingRuleCard({
  slug,
  rule,
  functionName,
  short = false,
  oldest = false,
}: {
  slug: string;
  rule: WaitingRule;
  functionName: string | null;
  short?: boolean;
  oldest?: boolean;
}) {
  const t = useTranslations("waiting");
  const label = useAgentLabel(useCompany().id);
  if (rule.offers.length > 0) return <WaitingOfferCard slug={slug} rule={rule} functionName={functionName} />;
  const agentName = rule.agentId
    ? label({ id: rule.agentId, name: rule.agentName })
    : null;
  const href = waitingRuleHref(slug, rule);
  return (
    <article
      data-testid="waiting-rule"
      className="relative flex min-w-0 flex-col gap-2 rounded-lg border border-warning/40 bg-card p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="line-clamp-3 min-w-0 break-words text-[13px] font-medium text-foreground">
          {rule.text}
        </p>
        <Badge variant="warning" className="shrink-0">
          {t("verbRule")}
        </Badge>
      </div>
      {!short && rule.reason ? (
        <p className="line-clamp-3 break-words text-[12px] text-muted-foreground">
          {rule.reason}
        </p>
      ) : null}
      <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
        {rule.agentId && agentName ? (
          <AgentAvatar id={rule.agentId} name={agentName} size="xs" />
        ) : null}
        <span className="truncate">
          {agentName ?? t("anAgent")} · {functionName ?? t("noFunction")} ·{" "}
          <RelativeTime at={rule.since} />
        </span>
      </p>
      <p className="truncate text-[12px] text-muted-foreground">
        <Link
          href={href}
          className="after:absolute after:inset-0 hover:underline"
        >
          {t("decideRule")}
        </Link>
      </p>
      {oldest ? <OldestMark /> : null}
    </article>
  );
}

/** The mark on the request that waited longest, as the mock draws it. */
function OldestMark() {
  const t = useTranslations("teams");
  return (
    <Badge
      variant="warning"
      data-testid="waiting-oldest"
      className="self-start"
    >
      {t("oldest")}
    </Badge>
  );
}
