"use client";

import { useEffect, useRef, useState } from "react";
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
 * P10a: the company's home is a conversation with the Chief of Staff. One read gives the Chief, the stage, the
 * drafted OKR, the open proposal, and the run whose words are streaming; the conversation task's thread is the
 * transcript. A company without a Chief keeps the dashboard as its landing.
 */
export function ChiefHome() {
  const company = useCompany();
  const router = useRouter();
  const t = useTranslations("nav");
  const state = useChiefState(company.id);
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
  return <ChiefDesk companyId={company.id} state={state.data} />;
}

/** The desk once the Chief is known: her transcript, what she is saying right now, her boards, and the box to answer her in. */
function ChiefDesk({ companyId, state }: { companyId: string; state: ChiefState }) {
  const thread = useThread(companyId, state.conversationTaskId);
  const send = useSendToChief(companyId);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [startersDismissed, setStartersDismissed] = useState(false);
  const chiefName = state.chief.name;
  const live = state.liveRunId !== null;
  // The chips are for a Boss who has not said anything yet; once a word is sent, or a run is replying, they are gone.
  const bossHasSpoken = (thread.data?.items ?? []).some((item) => item.type === "comment" && item.comment.author?.kind === "user");
  const showStarters = state.stage === "objective" && !startersDismissed && !bossHasSpoken && !live;

  const pick = (text: string) => {
    setStartersDismissed(true);
    send.mutate(text);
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
        {state.draftGoal ? <OkrBoard goal={state.draftGoal} agreed={AGREED_STAGES.has(state.stage)} companyId={companyId} /> : null}
        {state.proposal ? <TeamBoard approval={state.proposal} companyId={companyId} /> : null}
        {/* Pinned to the bottom of the column, as on the task page: the next move is always on screen. */}
        <div className="sticky bottom-0 z-10 -mx-1 flex flex-col gap-3 bg-background/95 px-1 pb-1 pt-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <Composer ref={composerRef} chiefName={chiefName} disabled={live} send={(body) => send.mutateAsync(body)} />
          {showStarters ? <Starters onPick={pick} onSomethingElse={somethingElse} /> : null}
        </div>
      </div>
    </PageContainer>
  );
}
