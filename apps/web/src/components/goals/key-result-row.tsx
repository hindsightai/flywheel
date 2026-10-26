"use client";

import { useTranslations } from "next-intl";
import { keyResultPercent, type BasisKind, type KeyResult } from "@hindsight-os/shared";
import { Badge, cn, type BadgeProps } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { usePatchKeyResult } from "@/lib/api/key-results";
import { useMe } from "@/lib/api/me";
import { ActorSelect } from "@/components/actor-select";
import { DIRECTION_SUFFIX, formatDate, formatKeyResultValue } from "@/lib/format";

/**
 * How certain the target is, in the badge's own tone: a fact the company established reads as settled, a guess it
 * has not tested reads as a warning, and the Boss's own word is neither — it is simply his.
 */
const BASIS_TONE: Record<BasisKind, BadgeProps["variant"]> = { finding: "success", assumption: "warning", boss: "default" };



/**
 * P10c R30, R31; spec §8.2. One number on the objective page: what it measures, what kind of number it is, what
 * its target rests on, the two marks P10b derives, where it stands, when it is due, and who holds it.
 *
 * Two rules the walk taught, and the reason this is its own component rather than markup inside a section:
 *
 * - **An unowned number says so and names nobody** (R31). Nine of the fifteen numbers had no owner. A row that
 *   fell back to the sub-objective's owner, or to the agent nearest in the response, would have hidden the one
 *   thing the Boss had to fix.
 * - **A number nobody has read has no reading.** `current` starts at zero in the database, so rendering
 *   "0 → 500" with an empty meter tells the Boss his channel has no subscribers when the truth is that nobody has
 *   looked. Until a reading exists the row shows the target alone, and draws no meter.
 */
export function KeyResultRow({ kr, companyId }: { kr: KeyResult; companyId: string }) {
  const t = useTranslations("goals.keyResults");
  const to = useTranslations("goals.objective");
  const target = formatKeyResultValue(kr.target, kr.unit);
  return (
    <li data-testid="objective-key-result" className="flex flex-col gap-2 border-b border-border/40 px-[21px] py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="min-w-0 flex-1 basis-40 truncate text-[13px] font-medium text-foreground">{kr.metric}</span>
        <Badge variant="outline" data-kind={kr.kind} title={t(`kindMeans.${kr.kind}`)}>
          {t(`kind.${kr.kind}`)}
        </Badge>
        <Badge
          variant={BASIS_TONE[kr.basis.kind]}
          data-testid="key-result-basis"
          data-basis={kr.basis.kind}
          {...(kr.basis.note ? { title: kr.basis.note } : {})}
        >
          {t(`basis.${kr.basis.kind}`)}
        </Badge>
        {kr.stale ? (
          <Badge variant="warning" data-testid="key-result-stale" title={t("staleMeans")}>
            {t("stale")}
          </Badge>
        ) : null}
        {kr.unmeasured ? (
          <Badge variant="neutral" data-testid="key-result-unmeasured" title={t("unmeasuredMeans")}>
            {t("unmeasured")}
          </Badge>
        ) : null}
        {kr.latestProgress ? (
          <span className="text-[13px] tabular-nums text-foreground">{t(`progress${DIRECTION_SUFFIX[kr.direction]}`, { current: formatKeyResultValue(kr.current, kr.unit), target })}</span>
        ) : (
          <span className="text-[13px] tabular-nums text-muted-foreground">{to("targetOnly", { target })}</span>
        )}
        <span className="text-[12px] tabular-nums text-muted-foreground">{t("due", { date: formatDate(kr.dueDate) })}</span>
        <span className="flex min-w-0 basis-44 justify-end">
          <KeyResultOwner kr={kr} companyId={companyId} />
        </span>
      </div>
      {kr.latestProgress ? (
        <div
          role="meter"
          data-testid="key-result-meter"
          aria-label={to("meterLabel", { metric: kr.metric })}
          aria-valuemin={0}
          aria-valuemax={kr.target}
          aria-valuenow={kr.current}
          className="h-1 w-full overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full rounded-full bg-primary" style={{ width: `${keyResultPercent(kr)}%` }} />
        </div>
      ) : null}
    </li>
  );
}

/**
 * Who holds this number, and the one place the Boss hands it to somebody.
 *
 * The row said "unowned" in a warning badge and gave him nothing to click. On a live company three of seven
 * numbers had no owner, and the whole row carried no control at all: the page named the problem, then sent him
 * away to find an agent and tell it by hand. The server has taken an owner on this record all along.
 */
function KeyResultOwner({ kr, companyId }: { kr: KeyResult; companyId: string }) {
  const t = useTranslations("goals.keyResults");
  const to = useTranslations("goals.objective");
  const agents = useAgents(companyId);
  const me = useMe();
  const patch = usePatchKeyResult(companyId);
  return (
    <ActorSelect
      value={kr.owner}
      onChange={(owner) => patch.mutate({ keyResultId: kr.id, patch: { owner } })}
      agents={agents.data ?? []}
      person={me.data?.user ?? null}
      noneLabel={t("unowned")}
      ariaLabel={to("ownerOf", { metric: kr.metric })}
      disabled={patch.isPending}
      // Unowned keeps the warning tone the badge had, because an unowned number is still the thing to fix.
      className={cn("h-7 w-full text-[12px]", kr.owner ? "" : "border-warning text-warning")}
      {...(kr.owner ? {} : { "data-testid": "key-result-unowned" })}
    />
  );
}
