"use client";

import { Gavel } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { STOP_SETTINGS, type BusinessFunction, type Stop, type StopSetting } from "@hindsight-os/shared";
import { Card, CardContent, SectionLabel, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@hindsight-os/ui";
import { useStops, useSetStopSetting } from "@/lib/api/stops";
import { useMe } from "@/lib/api/me";
import { useBusinessFunctions } from "@/lib/api/teams";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { TableSkeleton } from "@/components/page-skeleton";
import { StopOffer } from "@/components/stops/stop-offer";

/**
 * How strict each setting is. The same order the server uses.
 *
 * A move to a stricter setting is always allowed, so the control offers every one of them. A looser setting is
 * offered only when the solution declared it. The server holds the same rule and refuses anything else, so a
 * request this screen never makes is still refused.
 */
const STRICTNESS: Record<StopSetting, number> = { every_one: 2, a_sample: 1, never: 0 };

/** What the control offers for one stop: every tightening, the setting it is on, and the loosenings it declares. */
function offeredSettings(stop: Stop): StopSetting[] {
  return STOP_SETTINGS.filter((setting) => STRICTNESS[setting] >= STRICTNESS[stop.setting] || stop.canLoosenTo.includes(setting));
}

/**
 * Who approves what: one row per act a function waits on a person for.
 *
 * UX spec section 5.8. Each row carries the act, the setting now, the record the setting rests on, and the
 * control that moves it. Every stored stop is listed, including an act no agent performs yet. A person cannot
 * set a stop the screen leaves out.
 */
export function StopsPage() {
  const company = useCompany();
  const t = useTranslations("stops");
  const functions = useBusinessFunctions(company.id);

  if (functions.isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} description={t("subtitle")} />
        <TableSkeleton rows={3} />
      </PageContainer>
    );
  }
  if (functions.error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} description={t("subtitle")} />
        <ErrorState error={functions.error} onRetry={() => void functions.refetch()} />
      </PageContainer>
    );
  }

  const items = functions.data.items;
  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("subtitle")} />
      {items.length === 0 ? <EmptyState icon={Gavel} title={t("noFunctions")} description={t("noFunctionsHint")} /> : null}
      {items.map((fn: BusinessFunction) => (
        <FunctionStops key={fn.id} fn={fn} />
      ))}
    </PageContainer>
  );
}

function FunctionStops({ fn }: { fn: BusinessFunction }) {
  const company = useCompany();
  const t = useTranslations("stops");
  const stops = useStops(company.id, fn.id);
  const move = useSetStopSetting(company.id, fn.id);
  const me = useMe();
  const person = me.data?.user?.displayName;
  /** The setting inside a sentence: lowercase, and a sample as the number a person set. */
  const words = (stop: Stop, setting: StopSetting) => (setting === "a_sample" ? t("lowerOneIn", { count: stop.sampleOneIn }) : t(`lowerWord.${setting}`));

  if (stops.isPending) return <TableSkeleton rows={2} />;
  if (stops.error) return <ErrorState error={stops.error} onRetry={() => void stops.refetch()} />;

  return (
    <section className="flex flex-col gap-3" data-testid={`stops-${fn.slug}`}>
      <SectionLabel count={stops.data.items.length}>{fn.name}</SectionLabel>
      {/* One person approves every function today, so each section names that person. */}
      <p className="-mt-2 text-[12px] text-muted-foreground">{person ? t("approverNamed", { person }) : t("approverYou")}</p>
      {stops.data.items.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("noStops", { name: fn.name })}</p>
      ) : (
        <Card>
          <CardContent className="flex flex-col divide-y divide-border/40 p-0">
            {stops.data.items.map((stop: Stop) => (
              <div key={stop.id} className="flex flex-col gap-2 px-[21px] py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[13px] font-medium text-foreground">{stop.act}</span>
                    <span className="text-[12px] text-muted-foreground">{t("record", { clean: stop.cleanInARow, changes: stop.changesAsked })}</span>
                    <span className="text-[12px] text-muted-foreground">
                      {stop.canLoosenTo.length === 0 ? t("neverLoosens") : t("loosensTo", { settings: stop.canLoosenTo.map((setting) => words(stop, setting)).join(", ") })}
                    </span>
                  </span>
                  <Select
                    value={stop.setting}
                    disabled={move.isPending}
                    onValueChange={(next) =>
                      move.mutate(
                        { actKey: stop.actKey, setting: next as StopSetting },
                        { onSuccess: (moved) => toast.success(t("moved", { act: stop.act, setting: words(moved, moved.setting) })) },
                      )
                    }
                  >
                    <SelectTrigger className="w-auto min-w-[150px]" aria-label={t("settingFor", { act: stop.act })}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {offeredSettings(stop).map((setting) => (
                        <SelectItem key={setting} value={setting}>
                          {setting === "a_sample" ? t("oneIn", { count: stop.sampleOneIn }) : t(`word.${setting}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {/* The offer sits under the row it is about, so the record and the question a person answers are together. */}
                <StopOffer companyId={company.id} stop={stop} />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
