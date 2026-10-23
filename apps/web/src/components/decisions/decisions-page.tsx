"use client";

import { useState } from "react";
import { Vote } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { DECISION_URGENCIES, type DecisionUrgency } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Checkbox, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
import { useBundleDecide, useDecisionStats, useDecisions, useRaiseDecision } from "@/lib/api/decisions";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { Disclosure } from "@/components/disclosure";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";
import { DecisionCard } from "./decision-card";
import { DecisionQueuesPanel } from "./decision-queues-panel";
import { DecisionSettingsPanels } from "./decision-settings-panels";

/**
 * Everything waiting on a person, soonest-needed first.
 *
 * The bundle is an act, not an object: ticking several cards and pressing one button answers them together,
 * and the server refuses the set unless every one of them offers that answer. Paperclip builds a bundle
 * first and answers it second; this is the same outcome with one step instead of two.
 */
export function DecisionsPage({ embedded = false }: { embedded?: boolean | undefined }) {
  const company = useCompany();
  const t = useTranslations("decisions");
  const [archived, setArchived] = useState(false);
  const decisions = useDecisions(company.id, { status: archived ? "all" : "open", archived });
  const stats = useDecisionStats(company.id);
  const raise = useRaiseDecision(company.id);
  const bundle = useBundleDecide(company.id);

  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [urgency, setUrgency] = useState<DecisionUrgency>("soon");
  const [optionText, setOptionText] = useState("");
  const [picked, setPicked] = useState<string[]>([]);

  const items = decisions.data?.items ?? [];
  const pickedItems = items.filter((item) => picked.includes(item.id));
  // The verbs a bundle can use: only the answers every picked decision offers, which is what the server
  // enforces anyway. Offering a verb here that the server would refuse would be an error we chose to allow.
  const sharedVerbs = pickedItems.length === 0 ? [] : pickedItems.reduce<{ id: string; label: string }[]>((common, item) => {
    const options = item.options.length > 0 ? item.options : [{ id: "yes", label: t("card.yes") }, { id: "no", label: t("card.no") }];
    return common.filter((option) => options.some((candidate) => candidate.id === option.id));
  }, pickedItems[0]!.options.length > 0 ? pickedItems[0]!.options : [{ id: "yes", label: t("card.yes") }, { id: "no", label: t("card.no") }]);

  const toggle = (id: string, selected: boolean) => setPicked((current) => (selected ? [...current, id] : current.filter((candidate) => candidate !== id)));

  const Frame = embedded ? EmbeddedFrame : PageContainer;
  return (
    <Frame>
      {embedded ? null : <PageHeader title={t("page.title")} />}

      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="neutral">{t("page.open", { count: stats.data?.open ?? 0 })}</Badge>
        <Badge variant="neutral">{t("page.decidedToday", { count: stats.data?.decidedToday ?? 0 })}</Badge>
        {stats.data?.oldestOpenAt ? <span className="text-[12px] text-muted-foreground">{t("page.oldest", { when: formatDateTime(stats.data.oldestOpenAt) })}</span> : null}
        <div className="flex-1" />
        <label className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <Checkbox checked={archived} onCheckedChange={(value) => setArchived(value === true)} aria-label={t("page.showArchived")} />
          {t("page.showArchived")}
        </label>
      </div>

      <Card>
        <CardContent className="p-[21px]">
          <Disclosure label={t("page.raise")}>
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (!title.trim() || raise.isPending) return;
                const options = optionText
                  .split("\n")
                  .map((line) => line.trim())
                  .filter((line) => line.length > 0)
                  .map((label, index) => ({ id: `o${index + 1}`, label }));
                raise.mutate(
                  { title: title.trim(), detail: detail.trim(), urgency, options, taskId: null },
                  {
                    onSuccess: () => {
                      setTitle("");
                      setDetail("");
                      setOptionText("");
                      setUrgency("soon");
                      toast.success(t("page.raised"));
                    },
                  },
                );
              }}
            >
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="decision-title">{t("page.question")}</Label>
                <Input id="decision-title" value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t("page.questionPlaceholder")} maxLength={200} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="decision-detail">{t("page.detail")}</Label>
                <Textarea id="decision-detail" value={detail} onChange={(event) => setDetail(event.target.value)} placeholder={t("page.detailPlaceholder")} rows={3} maxLength={5000} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="decision-options">{t("page.options")}</Label>
                <Textarea id="decision-options" value={optionText} onChange={(event) => setOptionText(event.target.value)} rows={2} placeholder={t("page.optionsHint")} />
                <p className="text-[12px] text-muted-foreground">{t("page.optionsHint")}</p>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex min-w-[160px] flex-col gap-1.5">
                  <Label htmlFor="decision-urgency">{t("page.urgency")}</Label>
                  <Select value={urgency} onValueChange={(value) => setUrgency(value as DecisionUrgency)}>
                    <SelectTrigger id="decision-urgency" aria-label={t("page.urgency")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DECISION_URGENCIES.map((value) => (
                        <SelectItem key={value} value={value}>
                          {t(`urgencyLabel.${value}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex-1" />
                {/* Named differently from the fold above it, so "raise" means the fold and "raise it" means do it. */}
                <Button type="submit" variant="default" disabled={!title.trim() || raise.isPending}>
                  {t("page.raiseSubmit")}
                </Button>
              </div>
            </form>
          </Disclosure>
        </CardContent>
      </Card>

      {/* One answer for several questions, offered only while more than one is picked. */}
      {picked.length > 1 ? (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-2 p-[21px]">
            <span className="text-[13px] text-foreground">{t("page.selected", { count: picked.length })}</span>
            <div className="flex-1" />
            <Button variant="outline" size="sm" onClick={() => setPicked([])}>
              {t("page.clearSelection")}
            </Button>
            {sharedVerbs.map((option, index) => (
              <Button
                key={option.id}
                variant={index === 0 ? "default" : "outline"}
                size="sm"
                disabled={bundle.isPending}
                onClick={() => bundle.mutate({ decisionIds: picked, optionId: option.id, reason: "" }, { onSuccess: () => setPicked([]) })}
              >
                {option.label}
              </Button>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {decisions.isError ? <ErrorState error={decisions.error} onRetry={() => void decisions.refetch()} /> : null}
      {decisions.isPending ? <CardSkeleton /> : null}
      {decisions.isSuccess && items.length === 0 ? <EmptyState icon={Vote} title={t("page.empty")} description={t("page.emptyHint")} /> : null}

      <div className="flex flex-col gap-3">
        {items.map((decision) => (
          <DecisionCard key={decision.id} decision={decision} companyId={company.id} slug={company.slug} selectable selected={picked.includes(decision.id)} onSelect={toggle} />
        ))}
      </div>

      <DecisionQueuesPanel companyId={company.id} slug={company.slug} />
      <DecisionSettingsPanels companyId={company.id} />
    </Frame>
  );
}

function EmbeddedFrame({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-6">{children}</div>;
}
