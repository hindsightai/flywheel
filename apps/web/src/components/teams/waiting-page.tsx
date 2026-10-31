"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { useTranslations } from "next-intl";
import type { BusinessFunction, WaitingApprovalStep, WaitingGroup, WaitingItem } from "@hindsight-os/shared";
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, SectionLabel } from "@hindsight-os/ui";
import { decideApproval, fetchApproval } from "@/lib/api/approvals";
import { useErrorToast } from "@/lib/api/errors";
import { queryKeys } from "@/lib/api/keys";
import { isReviewable, useTeamWork } from "@/lib/team-work";
import { byWaitingTime, listsAsRows, waitingOn, waitingSince, waitsOutside } from "@/lib/traits";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { useDeliverableMedia } from "@/components/teams/deliverable-media";
import { askLabel, WaitingCard, waitingHref } from "@/components/teams/waiting-card";
import { WaitingQuestionCard, WaitingRuleCard } from "@/components/teams/waiting-question-card";
import { WorkTable } from "@/components/teams/work-table";

/**
 * Waiting on a person.
 *
 * One queue. It holds setup work on day zero and finished deliverables after that, because both are work
 * items with an ask. There is no separate setup table and no separate setup screen. Each row shows which
 * approval step it is at, so a person can tell one step from three. The questions the team's agents ask sit
 * in the same queue, under the function each task works for, before that function's work items. The rules an
 * agent proposed follow the questions.
 *
 * `teamSlug` narrows it to one team; without it the queue is the whole company, which is what the Needs you
 * row at the top of the rail opens.
 */
export function WaitingPage({ teamSlug }: { teamSlug?: string }) {
  const company = useCompany();
  const t = useTranslations("waiting");
  const { work, types, functions, isPending, error, refetch } = useTeamWork(company.id);
  const media = useDeliverableMedia(company.id);
  const [functionId, setFunctionId] = useState<string | null>(null);

  const teams = teamSlug === undefined ? work : work.filter((team) => team.team.slug === teamSlug);
  const title = teamSlug === undefined ? t("title") : (teams[0]?.team.name ?? t("title"));

  if (isPending) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <CardSkeleton />
      </PageContainer>
    );
  }
  if (error) {
    return (
      <PageContainer>
        <PageHeader title={t("title")} />
        <ErrorState error={error} onRetry={refetch} />
      </PageContainer>
    );
  }

  const groups: WaitingGroup[] = teams.flatMap((team) => team.waiting);
  const sizeOf = (group: WaitingGroup) => group.items.length + group.questions.length + group.rules.length;
  const total = groups.reduce((count, group) => count + sizeOf(group), 0);
  const shown = functionId === null ? groups : groups.filter((group) => group.businessFunctionId === functionId);
  const pending = groups.flatMap((group) => group.items).flatMap((item) => item.chain).filter((step) => step.status === "pending");

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={teamSlug === undefined ? undefined : [{ label: title }]} />

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-semibold text-foreground">{t("heading", { count: total })}</h2>
        </div>
        {pending.length > 0 ? <ApproveAll companyId={company.id} steps={pending} /> : null}
      </header>

      {groups.length > 0 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterByFunction")}>
          <FilterChip active={functionId === null} onClick={() => setFunctionId(null)} label={t("everyFunction")} count={total} />
          {groups.map((group) => (
            <FilterChip
              key={group.businessFunctionId ?? "none"}
              active={functionId === group.businessFunctionId}
              onClick={() => setFunctionId(group.businessFunctionId)}
              label={group.businessFunctionName ?? t("noFunction")}
              count={sizeOf(group)}
            />
          ))}
        </div>
      ) : null}

      {shown.length === 0 ? (
        <EmptyState icon={Clock} title={t("nothingWaiting")} description={t("nothingWaitingDetail")} />
      ) : (
        shown.map((group) => {
          const fn = functions.find((candidate: BusinessFunction) => candidate.id === group.businessFunctionId) ?? null;
          // A function that waits on somebody outside is read longest wait first. Every other queue keeps the order the server sent.
          const items = waitsOutside(fn) ? byWaitingTime(group.items, (row: WaitingItem) => row.case) : group.items;
          const on = (item: WaitingItem) => (waitsOutside(fn) ? waitingOn(item.case) : null);

          return (
            <section key={group.businessFunctionId ?? "none"} className="flex flex-col gap-3">
              <SectionLabel count={sizeOf(group)}>{group.businessFunctionName ?? t("noFunction")}</SectionLabel>
              {group.questions.length > 0 ? (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {group.questions.map((question) => (
                    <WaitingQuestionCard key={question.id} slug={company.slug} question={question} functionName={group.businessFunctionName} />
                  ))}
                </div>
              ) : null}
              {group.rules.length > 0 ? (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {group.rules.map((rule) => (
                    <WaitingRuleCard key={rule.id} slug={company.slug} rule={rule} functionName={group.businessFunctionName} />
                  ))}
                </div>
              ) : null}
              {group.items.length === 0 ? null : listsAsRows(fn) ? (
                <WorkTable
                  atLabel={t("waitingSince")}
                  rows={items.map((item) => ({
                    item: item.case,
                    href: waitingHref(company.slug, item, isReviewable(item.case, types, fn)),
                    functionName: group.businessFunctionName,
                    state: askLabel(item, t),
                    waitingOn: on(item),
                    at: waitingSince(item.case),
                  }))}
                />
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {items.map((item) => (
                    <WaitingCard
                      key={item.case.id}
                      slug={company.slug}
                      item={item}
                      functionName={group.businessFunctionName}
                      artifact={media.of(item.case)}
                      reviewable={isReviewable(item.case, types, fn)}
                      waitingOn={on(item)}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })
      )}
    </PageContainer>
  );
}

/**
 * The mock's "Approve all 12 of yours": every pending step the person holds, decided in order, after one confirmation.
 *
 * A chain step carries only the approval's id. The decision needs its kind and subject to pick its door. So
 * each step is read before it is decided. The loop stops at the first failure. The queue refreshes either way,
 * so the ones already approved leave it. The count takes every pending step as the person's own, which is the
 * rule today: the queue (`services/waiting.ts`) names no approver on a step.
 */
function ApproveAll({ companyId, steps }: { companyId: string; steps: WaitingApprovalStep[] }) {
  const t = useTranslations("waiting");
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(0);
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  const approveAll = useMutation({
    mutationFn: async () => {
      setDone(0);
      for (const step of steps) {
        const approval = await fetchApproval(companyId, step.approvalId);
        await decideApproval(companyId, approval, "approve", "");
        setDone((n) => n + 1);
      }
    },
    onSuccess: () => setOpen(false),
    onError: (err) => toastError(err),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
  });
  const count = steps.length;

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        {t("approveAll", { count })}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!approveAll.isPending) setOpen(next);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("approveAll", { count })}</DialogTitle>
            <DialogDescription>{t("approveAllDetail")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={approveAll.isPending} onClick={() => setOpen(false)}>
              {t("approveAllCancel")}
            </Button>
            <Button type="button" disabled={approveAll.isPending} onClick={() => approveAll.mutate()}>
              {approveAll.isPending ? t("approveAllProgress", { done, count }) : t("approveAllConfirm", { count })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function FilterChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn("rounded-full border px-3 py-1 text-[12px] transition-colors", active ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:text-foreground")}
    >
      {label} <span className="tabular-nums opacity-70">{count}</span>
    </button>
  );
}
