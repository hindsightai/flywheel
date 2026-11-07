"use client";

import { useTranslations } from "next-intl";
import type { Artifact, BusinessFunction, PipelineStage, WorkProductListItem } from "@hindsight-os/shared";
import { cn, RelativeTime } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useArtifact } from "@/lib/api/artifacts";
import { usePlan } from "@/lib/api/business-functions";
import { listsAsRows } from "@/lib/traits";
import { usePlanReadHref } from "@/components/business-functions/plan";
import { useCompany } from "@/components/company-context";
import { functionHref } from "@/components/nav-items";
import { paragraphsOf } from "@/components/teams/deliverable-card";
import { DeliverableMedia } from "@/components/teams/deliverable-media";
import type { WorkTab } from "@/components/teams/work-board";
import { workProductPath } from "@/components/work-products/part-of-chip";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MINUTES_A_WEEK = 7 * 24 * 60;
/** The most slots one function draws. A promise of more than this many a week draws the cards it has, and no empty slots. */
const MAX_SLOTS = 6;
/** The most cards a function with no weekly promise draws. */
const FALLBACK_CARDS = 3;
/** The most rows one list of a function with many small instances shows. */
const ROWS = 3;

/** The number of work products the function promises in seven days. Null when it makes no weekly promise. */
export function weeklyPromise(fn: BusinessFunction): number | null {
  const promise = fn.commitment;
  if (promise?.kind !== "rate" || promise.count === null || promise.periodMinutes !== MINUTES_A_WEEK) return null;
  return promise.count;
}

/** One card of the week: a published work product, one in progress, or a slot nothing fills yet. */
export type WeekCard = { kind: "published"; item: WorkProductListItem } | { kind: "progress"; item: WorkProductListItem } | { kind: "empty"; key: string };

/**
 * The cards of one function for this week, in order: published first, newest first, then the work in progress.
 *
 * A weekly promise of N draws N slots. A slot nothing fills says Not started. Without a weekly promise, the
 * newest published work and the work in progress fill up to three cards, and nothing shows as Not started.
 * `rest` counts what did not fit in a card.
 */
export function weekCards(
  promised: number | null,
  publishedThisWeek: readonly WorkProductListItem[],
  newestPublished: readonly WorkProductListItem[],
  inProgress: readonly WorkProductListItem[],
): { cards: WeekCard[]; restInProgress: number } {
  const slots = promised !== null && promised <= MAX_SLOTS ? promised : null;
  const cap = slots ?? (promised !== null ? MAX_SLOTS : FALLBACK_CARDS);
  const published = promised !== null ? publishedThisWeek : newestPublished;
  const filled: WeekCard[] = [...published.map((item) => ({ kind: "published" as const, item })), ...inProgress.map((item) => ({ kind: "progress" as const, item }))];
  // Published work always shows. The work in progress takes the slots that are left.
  const shown = filled.slice(0, Math.max(cap, Math.min(published.length, MAX_SLOTS)));
  const empty = slots === null ? 0 : Math.max(0, slots - shown.length);
  const cards = [...shown, ...Array.from({ length: empty }, (_, index) => ({ kind: "empty" as const, key: `empty-${index}` }))];
  return { cards, restInProgress: inProgress.length - shown.filter((card) => card.kind === "progress").length };
}

/** The plural of a type's label, lower case, for the sentence: "Article" gives "articles". */
export function nounOf(label: string, count: number): string {
  const word = label.toLowerCase();
  if (count === 1) return word;
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`;
  return `${word}s`;
}

/** The grid columns from sm up, by the number of cards. Five and six wrap to two rows of three. */
const COLUMNS: Record<number, string> = { 1: "sm:grid-cols-1", 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-4" };

/**
 * Block 3, "This week", for one function: is the team delivering what the plan promised?
 *
 * One sentence says how many of the promised work products went out, and how many are in progress. A row of cards
 * shows them: one slot per promised work product. A published card shows the picture of the finished work. A card
 * in progress has a dashed edge and names its stage and who has it. A slot nothing fills says Not started.
 */
export function WeekOfFunction({
  slug,
  fn,
  several,
  now,
  published,
  inProgress,
  handed,
  tabs,
  hrefOf,
  inProgressHref,
  publishedHref,
}: {
  slug: string;
  fn: BusinessFunction;
  several: boolean;
  now: number;
  /** The published work of the function, newest first. */
  published: readonly WorkProductListItem[];
  /** The work in progress of the function, in the order the cards show it. */
  inProgress: readonly WorkProductListItem[];
  /** What the team handed over that is not published work. */
  handed: readonly Artifact[];
  tabs: readonly WorkTab[];
  hrefOf: (artifact: Artifact) => string;
  inProgressHref: string;
  publishedHref: string;
}) {
  const t = useTranslations("teams");
  const promised = weeklyPromise(fn);
  const thisWeek = published.filter((item) => now - Date.parse(item.sentOutAt!) <= WEEK_MS);
  const waiting = inProgress.filter((item) => item.flags.waitingOnYou).length;
  const deliverables = fn.deliverableTypes.filter((type) => type.isDeliverable);
  const noun = (count: number) => (deliverables.length === 1 ? nounOf(deliverables[0]!.label, count) : t(count === 1 ? "weekItem" : "weekItems"));
  const publishedSentence =
    promised !== null ? t("weekPublished", { published: thisWeek.length, count: promised, noun: noun(promised) }) : t("weekPublishedCount", { count: thisWeek.length });
  const progressSentence =
    waiting === 0
      ? t("weekProgress", { count: inProgress.length })
      : waiting === inProgress.length
        ? t("weekProgressAllWait", { count: inProgress.length })
        : t("weekProgressSomeWait", { count: inProgress.length, waiting });
  const rows = listsAsRows(fn);
  const { cards, restInProgress } = weekCards(promised, thisWeek, published.slice(0, FALLBACK_CARDS), inProgress);
  const shownPublished = cards.filter((card) => card.kind === "published").length;
  const stagesOf = new Map(tabs.map((tab) => [tab.type.id, tab.stages]));
  const columns = COLUMNS[Math.min(cards.length, 3)] ?? "sm:grid-cols-3";
  const morePublished = published.length > shownPublished;
  return (
    <article data-testid="function-work" className="flex min-w-0 flex-col gap-3">
      <div data-testid="week-heading" className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <p data-testid="week-sentence" className="text-[15px] font-medium text-foreground">
          {several ? <span className="font-semibold">{t("weekFunction", { fn: fn.name })} </span> : null}
          {publishedSentence} {progressSentence}
        </p>
        <FunctionLinks slug={slug} fn={fn} several={several} />
      </div>

      {rows ? (
        <ul data-testid="work-list" className="flex flex-col divide-y divide-border rounded-lg border border-border bg-card px-3">
          {inProgress.slice(0, ROWS).map((item) => (
            <WorkRow key={item.id} kind={item.stage?.name ?? t("inProgress")} title={item.title} href={workProductPath(slug, item.id)} at={item.updatedAt} />
          ))}
          {published.slice(0, ROWS).map((item) => (
            <WorkRow key={item.id} kind={t("publishedRow")} title={item.title} href={workProductPath(slug, item.id)} at={item.sentOutAt!} prefix={t("out")} />
          ))}
        </ul>
      ) : cards.length > 0 ? (
        <ul data-testid="week-cards" className={cn("grid grid-cols-1 gap-3", columns)}>
          {cards.map((card) =>
            card.kind === "empty" ? (
              <EmptySlot key={card.key} />
            ) : card.kind === "published" ? (
              <PublishedCard key={card.item.id} slug={slug} item={card.item} />
            ) : (
              <ProgressCard key={card.item.id} slug={slug} item={card.item} stages={stagesOf.get(card.item.type.id) ?? []} />
            ),
          )}
        </ul>
      ) : null}

      {handed.length > 0 ? (
        <ul data-testid="handed-list" className="flex flex-col">
          {handed.slice(0, ROWS).map((artifact) => (
            <WorkRow key={artifact.id} kind={t("handedOver")} title={artifact.title} href={hrefOf(artifact)} at={artifact.createdAt} />
          ))}
        </ul>
      ) : null}

      {(!rows && restInProgress > 0) || (!rows && morePublished) || (rows && (inProgress.length > ROWS || published.length > ROWS)) ? (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-[12px]">
          {(rows ? inProgress.length > ROWS : restInProgress > 0) ? (
            <Link href={inProgressHref} className="text-info-text hover:underline">
              {t("seeAllInProgressCount", { count: rows ? inProgress.length : restInProgress })}
            </Link>
          ) : null}
          {(rows ? published.length > ROWS : morePublished) ? (
            <Link href={publishedHref} className="text-info-text hover:underline">
              {t("seeAllPublished")}
            </Link>
          ) : null}
        </p>
      ) : null}
    </article>
  );
}

/** The function's name and the link to its plan, in quiet type after the sentence. With several functions the sentence names the function. */
function FunctionLinks({ slug, fn, several }: { slug: string; fn: BusinessFunction; several: boolean }) {
  const company = useCompany();
  const tp = useTranslations("plan");
  const plan = usePlan(company.id, fn.id);
  const readHref = usePlanReadHref(fn, plan.data);
  return (
    <span data-testid="function-heading" className="flex items-baseline gap-x-2 text-[12px] text-muted-foreground">
      {several ? null : (
        <Link href={functionHref(slug, fn.slug)} className="hover:text-foreground hover:underline">
          {fn.name}
        </Link>
      )}
      {plan.data?.document ? (
        <>
          {several ? null : <span aria-hidden>·</span>}
          <Link href={readHref} className="text-info-text hover:underline">
            {tp("read")}
          </Link>
        </>
      ) : null}
    </span>
  );
}

/** The shape every card of the week shares: a picture on top, two lines of title and one line under it. Side by side on a phone. */
const CARD = "group relative flex min-w-0 overflow-hidden rounded-lg sm:flex-col";
const PICTURE = "relative w-24 shrink-0 overflow-hidden sm:h-24 sm:w-auto";
const BODY = "flex min-w-0 flex-1 flex-col justify-between gap-1 px-3.5 py-3";
const TITLE =
  "line-clamp-2 min-h-[2.5rem] break-words text-[13px] font-medium leading-5 text-foreground after:absolute after:inset-0 after:rounded-lg group-hover:underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring";

/**
 * A work product that went out this week. The picture is the finished work: its image or its video frame when it has
 * one, else a small drawn page. The title opens the work product page.
 */
function PublishedCard({ slug, item }: { slug: string; item: WorkProductListItem }) {
  const t = useTranslations("teams");
  const company = useCompany();
  const media = useArtifact(company.id, item.preview?.mediaArtifactId ?? null);
  const type = media.data?.asset?.contentType ?? "";
  const playable = type.startsWith("video/") || type.startsWith("image/");
  return (
    <li data-testid="sent-out-card" data-kind="published" className={cn(CARD, "border border-border bg-card shadow-sm transition-colors hover:border-foreground/30")}>
      <div aria-hidden className={cn(PICTURE, "bg-primary/10")}>
        {media.data && playable ? (
          <DeliverableMedia artifact={media.data} autoPlayable={false} className="h-full rounded-none border-0 object-cover" />
        ) : (
          <DrawnSheet text={paragraphsOf(item.preview?.text ?? "").slice(0, 3).join(" ")} />
        )}
      </div>
      <div className={BODY}>
        <Link href={workProductPath(slug, item.id)} title={item.title} className={TITLE}>
          {item.title}
        </Link>
        {item.sentOutAt ? <RelativeTime at={item.sentOutAt} prefix={t("out")} ago className="text-[12px] text-muted-foreground" /> : null}
      </div>
    </li>
  );
}

/**
 * A work product in progress. A dashed edge and a paler page say it is not out yet. The line under the title names
 * its stage and who has it now.
 */
function ProgressCard({ slug, item, stages }: { slug: string; item: WorkProductListItem; stages: readonly PipelineStage[] }) {
  const t = useTranslations("teams");
  const index = item.stage ? stages.findIndex((stage) => stage.id === item.stage!.id) : -1;
  const owner = index >= 0 ? stages[index]!.ownerAgentName : null;
  return (
    <li data-testid="in-progress-row" data-kind="progress" className={cn(CARD, "border border-dashed border-foreground/25 bg-card/60 transition-colors hover:border-foreground/40")}>
      <div aria-hidden className={cn(PICTURE, "bg-muted/60")}>
        <DrawnSheet draft />
      </div>
      <div className={BODY}>
        <Link href={workProductPath(slug, item.id)} title={item.title} className={TITLE}>
          {item.title}
        </Link>
        <span data-testid="in-progress-stage" className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
          <span className="truncate">
            {index >= 0 ? <span className="sr-only">{t("stageOf", { position: index + 1, count: stages.length })} </span> : null}
            {item.stage?.name ?? t("inProgress")}
          </span>
          <Who item={item} owner={owner} />
        </span>
      </div>
    </li>
  );
}

/** A promised slot that nothing fills yet. */
function EmptySlot() {
  const t = useTranslations("teams");
  return (
    <li data-testid="empty-slot" data-kind="empty" className="flex min-h-20 items-center justify-center rounded-lg border border-dashed border-border px-3 text-[12px] text-muted-foreground">
      {t("notStarted")}
    </li>
  );
}

/**
 * A small page that stands for a written work product. It carries no title and no number: the card's title says
 * which work it is. The page shows the opening of the work's own text in very small type, so each page looks like
 * its work. A draft page, or a page with no text, is paler and has grey lines.
 */
function DrawnSheet({ draft = false, text = "" }: { draft?: boolean; text?: string }) {
  return (
    <div
      data-testid="deliverable-sheet"
      className={cn(
        "absolute inset-x-3 bottom-0 top-3 flex flex-col gap-1.5 overflow-hidden rounded-t-md border border-b-0 px-3 pt-3 sm:inset-x-8 sm:top-4",
        draft ? "border-dashed border-foreground/20 bg-card/70" : "border-border bg-card shadow-sm",
      )}
    >
      <span className={cn("h-1.5 w-2/3 shrink-0 rounded-full", draft ? "bg-foreground/15" : "bg-foreground/70")} />
      {/* The text shows from sm up. On a phone the page is too narrow for it, and grey lines stand in. */}
      {text && !draft ? (
        <p data-testid="deliverable-sheet-text" className="hidden text-[6.5px] leading-[9px] text-muted-foreground sm:block">
          {text}
        </p>
      ) : null}
      <span className={cn("h-1 w-full rounded-full bg-muted", text && !draft && "sm:hidden")} />
      <span className={cn("h-1 w-full rounded-full bg-muted", text && !draft && "sm:hidden")} />
      {draft ? null : <span className={cn("h-1 w-5/6 rounded-full bg-muted", text && "sm:hidden")} />}
    </div>
  );
}

/** Who has the work now: you, a blocked task, the agent that works on it now, or the owner of its stage. */
function Who({ item, owner }: { item: WorkProductListItem; owner: string | null }) {
  const t = useTranslations("teams");
  const dot = <span aria-hidden>·</span>;
  if (item.flags.waitingOnYou)
    return (
      <>
        {dot}
        <span className="shrink-0 text-warning-text">{t("waitsOnYou")}</span>
      </>
    );
  if (item.flags.blocked)
    return (
      <>
        {dot}
        <span className="shrink-0 text-danger-text">{t("blockedRow")}</span>
      </>
    );
  if (item.workingNow) {
    const name = item.workingNow.agent.name;
    return (
      <>
        {dot}
        <span className="flex shrink-0 items-center gap-1">
          <span aria-hidden className="size-1.5 rounded-full bg-success" />
          <span className="sr-only">{t("agentWorking", { name })}</span>
          <span aria-hidden>{name}</span>
        </span>
      </>
    );
  }
  return owner ? (
    <>
      {dot}
      <span className="shrink-0">{owner}</span>
    </>
  ) : null;
}

/** One row of a list: what it is, its title, and when. DESIGN.md, the vocabulary, rule 1: a list uses relative time. */
function WorkRow({ kind, title, href, at, prefix }: { kind: string; title: string; href: string; at: string; prefix?: string }) {
  return (
    <li className="flex min-w-0 items-baseline gap-3 py-2">
      <span className="w-24 shrink-0 truncate text-[12px] text-muted-foreground">{kind}</span>
      <Link href={href} title={title} className="min-w-0 flex-1 truncate text-[13px] text-foreground hover:underline">
        {title}
      </Link>
      <RelativeTime at={at} {...(prefix ? { prefix } : {})} ago className="shrink-0 text-[12px] text-muted-foreground" />
    </li>
  );
}
