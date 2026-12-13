"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Clock } from "lucide-react";
import { useTranslations } from "next-intl";
import type { TaskWorkProduct, WaitingGroup, WaitingQuestion, WaitingRule, WaitingSignIn } from "@hindsight-os/shared";
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, SectionLabel } from "@hindsight-os/ui";
import { useErrorToast } from "@/lib/api/errors";
import { acceptInteraction } from "@/lib/api/interactions";
import { queryKeys } from "@/lib/api/keys";
import { useTeamWork, waitingOnPerson } from "@/lib/team-work";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { WaitingCard, WaitingRuleCard, WaitingSignInCard } from "@/components/teams/waiting-card";

interface Row {
  request: WaitingQuestion;
  functionName: string | null;
}

interface RuleRow {
  rule: WaitingRule;
  functionName: string | null;
}

interface SignInRow {
  signIn: WaitingSignIn;
  functionName: string | null;
}

/**
 * Waiting on you. UX spec section 5.4.
 *
 * One list of every task that needs the person. Each row carries one request with one of two verbs: approve or
 * answer. A row opens the place where the person decides. The requests to answer come first, with the
 * rules an agent proposed. The requests to approve follow. The filter narrows the list to one business function.
 *
 * `teamSlug` narrows it to one team, which the rail's Waiting on you row opens. Without it the list is the whole
 * organization, which the organization overview opens.
 */
export function WaitingPage({ teamSlug }: { teamSlug?: string }) {
  const company = useCompany();
  const t = useTranslations("waiting");
  const { work, queue, isPending, error, refetch } = useTeamWork(company.id);
  const [functionId, setFunctionId] = useState<string | null | undefined>(undefined);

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

  // The whole organization reads the whole queue, as the count in the rail does. A request on a task in no team
  // reaches no team, and the page said "Nothing waits on you" under a rail that counted it.
  const groups: WaitingGroup[] = teamSlug === undefined ? waitingOnPerson(queue, { kind: "organization" }).groups : teams.flatMap((team) => team.waiting);
  // The work product of each request's task. The function tasks carry it, so the page needs no other request.
  const workProductOf = new Map<string, TaskWorkProduct>(teams.flatMap((team) => team.items.flatMap((item) => (item.workProduct ? [[item.id, item.workProduct] as const] : []))));
  const sizeOf = (group: WaitingGroup) => group.questions.length + group.rules.length + group.signIns.length;
  const total = groups.reduce((count, group) => count + sizeOf(group), 0);
  const shown = functionId === undefined ? groups : groups.filter((group) => group.businessFunctionId === functionId);
  const requests: Row[] = shown.flatMap((group) => group.questions.map((request) => ({ request, functionName: group.businessFunctionName })));
  const rules: RuleRow[] = shown.flatMap((group) => group.rules.map((rule) => ({ rule, functionName: group.businessFunctionName })));
  const signIns: SignInRow[] = shown.flatMap((group) => group.signIns.map((signIn) => ({ signIn, functionName: group.businessFunctionName })));
  const toAnswer = requests.filter((row) => row.request.verb === "answer");
  const toApprove = requests.filter((row) => row.request.verb === "approve");
  const allApprove = groups.flatMap((group) => group.questions).filter((request) => request.verb === "approve");
  const canApproveAtOnce = allApprove.filter((request) => !request.readFirst);
  const allAnswer = total - allApprove.length;

  return (
    <PageContainer>
      <PageHeader title={t("title")} crumbs={teamSlug === undefined ? undefined : [{ label: title }]} />

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-semibold text-foreground">{t("heading", { count: total })}</h2>
          {total > 0 ? <p className="mt-1 text-[13px] text-muted-foreground">{t("headingDetail", { approve: allApprove.length, answer: allAnswer })}</p> : null}
        </div>
        {/* A person reads a plan or a hire, so one click for all leaves them out. */}
        {canApproveAtOnce.length > 0 ? <ApproveAll companyId={company.id} requests={canApproveAtOnce} /> : null}
      </header>

      {groups.length > 0 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("filterByFunction")}>
          <FilterChip active={functionId === undefined} onClick={() => setFunctionId(undefined)} label={t("everyFunction")} count={total} />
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

      {requests.length === 0 && rules.length === 0 && signIns.length === 0 ? (
        <EmptyState icon={Clock} title={t("nothingWaiting")} description={t("nothingWaitingDetail")} />
      ) : (
        <>
          {toAnswer.length + rules.length + signIns.length > 0 ? (
            <section className="flex flex-col gap-3" aria-label={t("toAnswer")}>
              <SectionLabel count={toAnswer.length + rules.length + signIns.length}>{t("toAnswer")}</SectionLabel>
              <ul className="flex flex-col gap-2">
                {/* A sign-in comes first. The agent that asked cannot do the work without it. */}
                {signIns.map((row) => (
                  <li key={row.signIn.id}>
                    <WaitingSignInCard slug={company.slug} signIn={row.signIn} functionName={row.functionName} />
                  </li>
                ))}
                {toAnswer.map((row) => (
                  <li key={row.request.id}>
                    <WaitingCard slug={company.slug} request={row.request} functionName={row.functionName} workProduct={workProductOf.get(row.request.taskId) ?? null} />
                  </li>
                ))}
                {rules.map((row) => (
                  <li key={row.rule.id}>
                    <WaitingRuleCard slug={company.slug} rule={row.rule} functionName={row.functionName} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {toApprove.length > 0 ? (
            <section className="flex flex-col gap-3" aria-label={t("toApprove")}>
              <SectionLabel count={toApprove.length}>{t("toApprove")}</SectionLabel>
              <ul className="flex flex-col gap-2">
                {toApprove.map((row) => (
                  <li key={row.request.id}>
                    <WaitingCard slug={company.slug} request={row.request} functionName={row.functionName} workProduct={workProductOf.get(row.request.taskId) ?? null} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </PageContainer>
  );
}

/**
 * The mock's "Approve all 12": every request to approve, accepted in order, after one confirmation.
 *
 * The loop stops at the first failure. The list refreshes either way, so the requests already approved leave it.
 */
function ApproveAll({ companyId, requests }: { companyId: string; requests: WaitingQuestion[] }) {
  const t = useTranslations("waiting");
  const [selected, setSelected] = useState<WaitingQuestion[] | null>(null);
  const [done, setDone] = useState(0);
  const queryClient = useQueryClient();
  const toastError = useErrorToast();
  const approveAll = useMutation({
    mutationFn: async (confirming: WaitingQuestion[]) => {
      setDone(0);
      for (const request of confirming) {
        await acceptInteraction(companyId, request.id, request.requestAttemptId ? { shownAttemptId: request.requestAttemptId } : {});
        setDone((n) => n + 1);
      }
    },
    onSuccess: () => setSelected(null),
    onError: (err) => toastError(err),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) }),
  });
  const count = selected?.length ?? requests.length;

  return (
    <>
      <Button type="button" onClick={() => setSelected(requests)}>
        {t("approveAll", { count })}
      </Button>
      <Dialog
        open={selected !== null}
        onOpenChange={(next) => {
          if (!approveAll.isPending) setSelected(next ? requests : null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("approveAll", { count })}</DialogTitle>
            <DialogDescription>{t("approveAllDetail")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={approveAll.isPending} onClick={() => setSelected(null)}>
              {t("approveAllCancel")}
            </Button>
            <Button type="button" disabled={approveAll.isPending} onClick={() => selected && approveAll.mutate(selected)}>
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
