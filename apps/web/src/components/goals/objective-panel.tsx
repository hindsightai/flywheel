"use client";

import { useTranslations } from "next-intl";
import { blockedKind } from "@hindsight-os/shared";
import { Badge, type BadgeProps } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useSendToChief } from "@/lib/api/chief";
import type { InFlightItem, OpenWithBossItem } from "@/lib/api/structure";
import { formatDate } from "@/lib/format";
import { Composer } from "@/components/chief/composer";

const KIND_TONE: Record<ReturnType<typeof blockedKind>, BadgeProps["variant"]> = {
  needs_decision: "destructive",
  agent_stopped: "warning",
  budget: "warning",
  setup: "warning",
  waiting: "neutral",
};

/**
 * Who is waiting, by name. No face: the response carries a name and not an agent id, and `Identity` draws its
 * palette from the id precisely so a rename keeps the same face — feeding it the name instead would give the same
 * agent a different face in every list.
 */
function Who({ name, fallback }: { name: string | null; fallback: string }) {
  return <span className="min-w-0 truncate text-[11px] text-muted-foreground">{name ?? fallback}</span>;
}

/**
 * P10c §8.1 part 5. The rail: what is waiting for the Boss, what is moving without him, and the box he answers
 * the Chief in.
 *
 * The first list is the walk's finding made visible. Five things needed the Boss and all five were filed as tasks
 * inside projects, where he never looked — one of them, `ALPINE-3`, carried two of them in its title. Each row
 * says what kind of wait it is (the shared `blockedKind`, the same five words the inbox uses) and how long it has
 * been one, which is enough to choose what to clear first without opening anything.
 *
 * The box posts to the Chief of Staff's conversation through the hook her own home page uses, so the Boss's words
 * land in the one thread she reads rather than in a second inbox nobody does.
 */
export function ObjectivePanel({
  companyId,
  slug,
  openWithBoss,
  inFlight,
}: {
  companyId: string;
  slug: string;
  openWithBoss: readonly OpenWithBossItem[];
  inFlight: readonly InFlightItem[];
}) {
  const t = useTranslations("goals.objective");
  const tt = useTranslations("tasks");
  const tk = useTranslations("inbox.blocked");
  const agents = useAgents(companyId);
  const send = useSendToChief(companyId);
  const chief = (agents.data ?? []).find((candidate) => candidate.role === "chief_of_staff") ?? null;

  const hrefOf = (item: OpenWithBossItem) => (item.kind === "task" ? `/c/${slug}/tasks/${item.identifier}` : `/c/${slug}/projects/${item.id}`);

  return (
    <aside aria-label={t("rail")} className="flex w-full shrink-0 flex-col divide-y divide-border rounded-lg border border-border bg-card lg:w-[320px]">
      <section data-testid="objective-open-with-you" aria-labelledby="objective-open-heading" className="flex flex-col gap-2 p-4">
        <div className="flex items-center gap-2">
          <h2 id="objective-open-heading" className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {t("openWithYou")}
          </h2>
          {openWithBoss.length > 0 ? <Badge variant="destructive">{openWithBoss.length}</Badge> : null}
        </div>
        {openWithBoss.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">{t("nothingOpen")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {openWithBoss.map((item) => (
              <li key={`${item.kind}:${item.id}`} className="flex flex-col gap-1">
                <Link href={hrefOf(item)} className="text-[12.5px] leading-[17px] font-medium text-foreground hover:underline">
                  {item.title}
                </Link>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Who name={item.agentName} fallback={tt("unassigned")} />
                  {item.blockedCode ? (
                    <Badge variant={KIND_TONE[blockedKind(item.blockedCode)]} data-testid="open-with-you-kind">
                      {tk(`kind.${blockedKind(item.blockedCode)}`)}
                    </Badge>
                  ) : null}
                  <span className="whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">{t("held", { days: item.sinceDays })}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section data-testid="objective-in-flight" aria-labelledby="objective-flight-heading" className="flex flex-col gap-2 p-4">
        <div className="flex items-center gap-2">
          <h2 id="objective-flight-heading" className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {t("inFlight")}
          </h2>
          {inFlight.length > 0 ? <Badge variant="neutral">{inFlight.length}</Badge> : null}
        </div>
        {inFlight.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">{t("nothingInFlight")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {inFlight.map((item) => (
              <li key={item.taskId} className="flex flex-col gap-1">
                <Link href={`/c/${slug}/tasks/${item.identifier}`} className="text-[12.5px] leading-[17px] font-medium text-foreground hover:underline">
                  {item.title}
                </Link>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Who name={item.agentName} fallback={tt("unassigned")} />
                  {/*
                    Stopped, and not on his answer. This list held work in progress only, so the one task that
                    moved a number off zero was invisible here while it sat blocked on another task.
                  */}
                  {item.blockedCode ? <Badge variant={KIND_TONE[blockedKind(item.blockedCode)]}>{tk(`kind.${blockedKind(item.blockedCode)}`)}</Badge> : null}
                  {/* A task with no due date says nothing about one: a dash reads as a date that is set to nothing. */}
                  {item.dueDate ? <span className="whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">{t("dueOn", { date: formatDate(item.dueDate) })}</span> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {chief ? (
        <section aria-labelledby="objective-ask-heading" className="flex flex-col gap-2 p-4">
          <h2 id="objective-ask-heading" className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {t("askChief", { name: chief.name })}
          </h2>
          <p className="text-[12px] leading-[17px] text-muted-foreground">{t("askChiefHint")}</p>
          <Composer chiefName={chief.name} send={(body) => send.mutateAsync(body)} />
        </section>
      ) : null}
    </aside>
  );
}
