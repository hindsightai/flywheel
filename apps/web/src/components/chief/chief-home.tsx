"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { ChiefState } from "@hindsight-os/shared";
import { useRouter } from "@/i18n/navigation";
import { useChiefState, useSendToChief } from "@/lib/api/chief";
import { isApiError } from "@/lib/api/client";
import { useThread } from "@/lib/api/tasks";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton, PageSkeleton } from "@/components/page-skeleton";
import { Composer } from "./composer";
import { LiveReply } from "./live-reply";
import { OkrBoard } from "./okr-board";
import { Starters } from "./starters";
import { TeamBoard } from "./team-board";
import { Transcript } from "./transcript";

/** From `team_pending` on, the OKR is agreed: the board stops asking. */
const AGREED_STAGES: ReadonlySet<ChiefState["stage"]> = new Set(["team_pending", "team", "running", "complete"]);

/**
 * How long the Chief is polled every two seconds after the Boss acts. Her wake is pending when the send resolves and
 * the run row lands a moment later, so the invalidation that follows the send usually sees no live run yet.
 */
const BRISK_MS = 15_000;

/** True for `BRISK_MS` after `arm()` is called; re-evaluated on every render and once more when the window closes. */
function useBriskWindow(): { brisk: boolean; arm: () => void } {
  const [briskUntil, setBriskUntil] = useState(0);
  const [, rerender] = useState(0);
  const arm = useCallback(() => setBriskUntil(Date.now() + BRISK_MS), []);
  useEffect(() => {
    if (briskUntil === 0) return;
    const timer = setTimeout(() => rerender((n) => n + 1), Math.max(0, briskUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [briskUntil]);
  return { brisk: Date.now() < briskUntil, arm };
}

/**
 * P10a: the company's home is a conversation with the Chief of Staff. One read gives the Chief, the stage, the
 * drafted OKR, the open proposal, and the run whose words are streaming; the conversation task's thread is the
 * transcript. A company without a Chief keeps the dashboard as its landing.
 */
export function ChiefHome() {
  const company = useCompany();
  const router = useRouter();
  const t = useTranslations("nav");
  const { brisk, arm } = useBriskWindow();
  const state = useChiefState(company.id, { brisk });
  const noChief = isApiError(state.error) && (state.error.status === 404 || state.error.code === "not_found");

  useEffect(() => {
    if (noChief) router.replace(`/c/${company.slug}/overview`);
  }, [noChief, router, company.slug]);

  if (state.isPending || noChief) return <PageSkeleton />;
  if (state.error) {
    return (
      <PageContainer>
        <PageHeader title={t("chief")} />
        <ErrorState error={state.error} onRetry={() => void state.refetch()} />
      </PageContainer>
    );
  }
  return <ChiefDesk companyId={company.id} state={state.data} onActed={arm} />;
}

/**
 * The desk once the Chief is known: her transcript, what she is saying right now, her boards, and the box to answer
 * her in. `onActed` fires after anything that wakes her — a message, a nudged target, an agreement, a decision on the
 * team — so the page polls briskly for the run that follows.
 */
function ChiefDesk({ companyId, state, onActed }: { companyId: string; state: ChiefState; onActed: () => void }) {
  const thread = useThread(companyId, state.conversationTaskId);
  const send = useSendToChief(companyId);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [startersDismissed, setStartersDismissed] = useState(false);
  const chiefName = state.chief.name;
  const live = state.liveRunId !== null;
  // The chips are for a Boss who has not said anything yet; once a word is sent, or a run is replying, they are gone.
  const bossHasSpoken = (thread.data?.items ?? []).some((item) => item.type === "comment" && item.comment.author?.kind === "user");
  const showStarters = state.stage === "objective" && !startersDismissed && !bossHasSpoken && !live;

  const sendToChief = async (body: string) => {
    const sent = await send.mutateAsync(body);
    onActed();
    return sent;
  };
  const pick = (text: string) => {
    setStartersDismissed(true);
    void sendToChief(text).catch(() => undefined);
  };
  const somethingElse = () => {
    setStartersDismissed(true);
    composerRef.current?.focus();
  };

  return (
    <PageContainer>
      <PageHeader title={chiefName} />
      <div className="flex flex-col gap-4">
        {thread.isPending ? <CardSkeleton className="h-40" /> : thread.error ? <ErrorState error={thread.error} onRetry={() => void thread.refetch()} /> : <Transcript items={thread.data.items} chiefName={chiefName} />}
        {state.liveRunId ? <LiveReply companyId={companyId} runId={state.liveRunId} chiefName={chiefName} /> : null}
        {state.draftGoal ? <OkrBoard goal={state.draftGoal} agreed={AGREED_STAGES.has(state.stage)} companyId={companyId} onActed={onActed} /> : null}
        {state.proposal ? <TeamBoard key={state.proposal.id} approval={state.proposal} companyId={companyId} keyResults={state.draftGoal?.keyResults} onActed={onActed} /> : null}
        {/* Pinned to the bottom of the column, as on the task page: the next move is always on screen. */}
        <div className="sticky bottom-0 z-10 -mx-1 flex flex-col gap-3 bg-background/95 px-1 pb-1 pt-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <Composer ref={composerRef} chiefName={chiefName} disabled={live} send={sendToChief} />
          {showStarters ? <Starters onPick={pick} onSomethingElse={somethingElse} /> : null}
        </div>
      </div>
    </PageContainer>
  );
}
