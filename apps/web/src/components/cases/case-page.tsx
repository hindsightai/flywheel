"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Case, CaseEvent } from "@hindsight-os/shared";
import { Badge, Button, Card, CardContent, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useAgents } from "@/lib/api/agents";
import { useBusinessFunctions } from "@/lib/api/teams";
import { indexTypes, isDeliverable } from "@/lib/team-work";
import {
  useBlockCase,
  useCase,
  useCaseAutomation,
  useCaseEvents,
  useCaseRollup,
  useCaseTree,
  useClaimCase,
  useNoteOnCase,
  useReleaseCase,
  useReopenCase,
  useResolveCase,
  useRerunStage,
  useRetryAutomation,
  useTransitionCase,
  useUnblockCase,
} from "@/lib/api/cases";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { useCompany } from "@/components/company-context";
import { AgentOnIt } from "@/components/work/agent-on-it";
import { WorkItem } from "@/components/work/work-item";
import { EventSentence } from "@/components/cases/event-sentence";
import { Disclosure } from "@/components/disclosure";
import { Markdown } from "@/components/markdown";
import { ErrorState } from "@/components/error-state";
import { CardSkeleton } from "@/components/page-skeleton";
import { formatDateTime } from "@/lib/format";

/**
 * One case.
 *
 * The move control offers only the stages the graph allows: a button that produced a refusal would be a
 * button that should not have been there. A terminal stage says so rather than showing an empty picker.
 */
export function CasePage({ caseId }: { caseId: string }) {
  const company = useCompany();
  const t = useTranslations("cases");
  const subject = useCase(company.id, caseId);
  const events = useCaseEvents(company.id, caseId);
  const rollup = useCaseRollup(company.id, caseId);
  const transition = useTransitionCase(company.id);
  const resolve = useResolveCase(company.id);
  const reopen = useReopenCase(company.id);
  const claim = useClaimCase(company.id);
  const release = useReleaseCase(company.id);
  const agents = useAgents(company.id);
  const functions = useBusinessFunctions(company.id);
  const [resolution, setResolution] = useState("");

  if (subject.isError) return <ErrorState error={subject.error} onRetry={() => void subject.refetch()} />;
  if (subject.isPending || !subject.data) return <CardSkeleton />;
  const current = subject.data;

  /*
   * A work item that asks a person gets the screen for the question, not the generic case page.
   *
   * UX spec 5.6 and 5.7. Setup is work items in the ordinary queue, so a person who picks a solution lands on
   * these, and the stage machinery behind them is beside the point until the question is answered.
   */
  if (current.asks) return <WorkItem work={current} ask={current.asks} />;

  return (
    <PageContainer>
      <PageHeader
        title={current.title}
        description={current.description || undefined}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href={`/c/${company.slug}/cases`}>{t("back")}</Link>
            </Button>
            {current.status === "open" ? (
              current.claimedByAgentId ? (
                <Button variant="outline" size="sm" disabled={release.isPending} onClick={() => release.mutate(caseId, { onSuccess: () => toast.success(t("released")) })}>
                  {t("release")}
                </Button>
              ) : (
                <ClaimControl caseId={caseId} agents={(agents.data ?? []).map((agent) => ({ id: agent.id, name: agent.name }))} onClaim={(agentId) => claim.mutate({ caseId, agentId }, { onSuccess: () => toast.success(t("claimed")) })} pending={claim.isPending} />
              )
            ) : null}
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <span className="font-mono text-[11px] text-muted-foreground">{current.identifier}</span>
        {current.pipelineKey ? <Badge variant="neutral">{current.pipelineKey}</Badge> : <Badge variant="neutral">{t("noPipeline")}</Badge>}
        {current.stageName ? <Badge variant="neutral">{current.stageName}</Badge> : null}
        <Badge variant={current.status === "open" ? "neutral" : "success"}>{t(`status.${current.status}`)}</Badge>
        <span className="text-[12px] text-muted-foreground">{current.claimedByAgentName ? t("claimedBy", { name: current.claimedByAgentName }) : t("unclaimed")}</span>
        {rollup.data && rollup.data.total > 1 ? (
          <span className="text-[12px] text-muted-foreground" data-testid="case-rollup">
            {rollup.data.allDone ? t("allDone") : t("rollup", { resolved: rollup.data.resolved, total: rollup.data.total })}
          </span>
        ) : null}
      </div>

      {/* A deliverable's text is the thing itself, so it comes before the controls, as on the review page. */}
      {isDeliverable(current, indexTypes(functions.data?.items ?? [])) && current.description.trim() ? (
        <Card>
          <CardContent data-testid="deliverable-text" className="p-[21px]">
            <Markdown slug={company.slug}>{current.description}</Markdown>
          </CardContent>
        </Card>
      ) : null}

      {/* Where it may go next, and nowhere else. */}
      {current.status === "open" ? (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-2 p-[21px]">
            {current.nextStages.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{t("terminal")}</p>
            ) : (
              <>
                <span className="text-[13px] text-foreground">{t("moveTo")}</span>
                {current.nextStages.map((stage) => (
                  <Button
                    key={stage.stageId}
                    variant="outline"
                    size="sm"
                    disabled={transition.isPending}
                    onClick={() => transition.mutate({ caseId, toStageId: stage.stageId }, { onSuccess: () => toast.success(t("moved")) })}
                  >
                    {stage.stageName}
                  </Button>
                ))}
              </>
            )}
            <div className="flex-1" />
            <Input value={resolution} onChange={(event) => setResolution(event.target.value)} placeholder={t("resolveNote")} aria-label={t("resolveNote")} className="min-w-[180px] flex-1" maxLength={500} />
            <Button variant="default" size="sm" disabled={resolve.isPending} onClick={() => resolve.mutate({ caseId, resolution: resolution.trim() }, { onSuccess: () => toast.success(t("resolved2")) })}>
              {t("resolve")}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-3 p-[21px]">
            <p className="text-[13px] text-foreground">{current.resolution || t(`status.${current.status}`)}</p>
            <div className="flex-1" />
            <Button variant="outline" size="sm" disabled={reopen.isPending} onClick={() => reopen.mutate(caseId, { onSuccess: () => toast.success(t("reopened")) })}>
              {t("reopen")}
            </Button>
          </CardContent>
        </Card>
      )}

      <Blockers subject={current} />
      <Work subject={current} />
      <Timeline caseId={caseId} events={events.data?.items ?? []} />
      <Children caseId={caseId} />
      <Automation caseId={caseId} />
    </PageContainer>
  );
}

function ClaimControl({ caseId, agents, onClaim, pending }: { caseId: string; agents: { id: string; name: string }[]; onClaim: (agentId: string) => void; pending: boolean }) {
  const t = useTranslations("cases");
  const [agentId, setAgentId] = useState<string>("");
  void caseId;
  return (
    <div className="flex items-center gap-2">
      <Select value={agentId} onValueChange={setAgentId}>
        <SelectTrigger aria-label={t("claim")} className="w-[160px]">
          {/* Not "Nobody has it": that sentence is already in the header, and a placeholder repeating it reads as a second claim about the same fact. */}
          <SelectValue placeholder={t("pickAgent")} />
        </SelectTrigger>
        <SelectContent>
          {agents.map((agent) => (
            <SelectItem key={agent.id} value={agent.id}>
              {agent.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button variant="outline" size="sm" disabled={pending || agentId === ""} onClick={() => onClaim(agentId)}>
        {t("claim")}
      </Button>
    </div>
  );
}

function Blockers({ subject }: { subject: Case }) {
  const company = useCompany();
  const t = useTranslations("cases");
  const block = useBlockCase(company.id);
  const unblock = useUnblockCase(company.id);
  const [cause, setCause] = useState("");
  const [detail, setDetail] = useState("");
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("blockers")}</h2>
        <ul className="flex flex-col gap-2">
          {subject.blockers.map((blocker) => (
            <li key={blocker.id} className="flex flex-wrap items-center gap-3 text-[12px]">
              <Badge variant="warning">{blocker.cause}</Badge>
              <span className="text-muted-foreground">{blocker.detail}</span>
              <span className="text-muted-foreground">{formatDateTime(blocker.since)}</span>
              <div className="flex-1" />
              <Button variant="outline" size="sm" disabled={unblock.isPending} onClick={() => unblock.mutate({ caseId: subject.id, blockerId: blocker.id })}>
                {t("clearBlocker")}
              </Button>
            </li>
          ))}
        </ul>
        <Disclosure label={t("addBlocker")}>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-[160px] flex-col gap-1.5">
              <Label htmlFor="blocker-cause">{t("blockerCause")}</Label>
              <Input id="blocker-cause" value={cause} onChange={(event) => setCause(event.target.value)} maxLength={60} />
            </div>
            <div className="flex min-w-[200px] flex-1 flex-col gap-1.5">
              <Label htmlFor="blocker-detail">{t("blockerDetail")}</Label>
              <Input id="blocker-detail" value={detail} onChange={(event) => setDetail(event.target.value)} maxLength={500} />
            </div>
            <Button
              variant="outline"
              disabled={!cause.trim() || block.isPending}
              onClick={() =>
                block.mutate(
                  { caseId: subject.id, input: { cause: cause.trim(), detail: detail.trim() } },
                  {
                    onSuccess: () => {
                      setCause("");
                      setDetail("");
                    },
                  },
                )
              }
            >
              {t("addBlocker")}
            </Button>
          </div>
        </Disclosure>
      </CardContent>
    </Card>
  );
}

/** The agent's conversation on the first work task, then the other linked tasks as a list. */
function Work({ subject }: { subject: Case }) {
  const company = useCompany();
  const workTask = subject.tasks.find((link) => link.role === "work") ?? null;
  const others = subject.tasks.filter((link) => link !== workTask);
  if (subject.tasks.length === 0) return null;
  return (
    <>
      {workTask ? <AgentOnIt companyId={company.id} taskId={workTask.taskId} /> : null}
      {others.length > 0 ? <TaskLinks links={others} /> : null}
    </>
  );
}

function TaskLinks({ links }: { links: Case["tasks"] }) {
  const company = useCompany();
  const t = useTranslations("cases");
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("tasks")}</h2>
        <ul className="flex flex-col gap-1">
          {links.map((link) => (
            <li key={link.taskId} className="flex flex-wrap items-center gap-3 text-[12px]">
              <Link href={`/c/${company.slug}/tasks/${link.taskIdentifier}`} className="font-mono text-foreground hover:underline">
                {link.taskIdentifier}
              </Link>
              <span className="text-foreground">{link.taskTitle}</span>
              <Badge variant="neutral">{link.taskStatus}</Badge>
              {link.role === "output" ? <Badge variant="info">{link.role}</Badge> : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function Timeline({ caseId, events }: { caseId: string; events: CaseEvent[] }) {
  const company = useCompany();
  const t = useTranslations("cases");
  const note = useNoteOnCase(company.id);
  const [body, setBody] = useState("");
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("timeline")}</h2>
        <ul className="flex flex-col gap-1">
          {events.map((event) => (
            <li key={event.id} className="flex flex-wrap items-center gap-3 text-[12px]">
              <span className="text-foreground">
                <EventSentence event={event} />
              </span>
              {event.kind === "note" ? <span className="text-muted-foreground">{String(event.data.body ?? "")}</span> : null}
              <div className="flex-1" />
              <span className="text-muted-foreground">{formatDateTime(event.createdAt)}</span>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-end gap-3">
          <Textarea value={body} onChange={(event) => setBody(event.target.value)} rows={2} aria-label={t("note")} placeholder={t("note")} className="min-w-[200px] flex-1" />
          <Button variant="outline" disabled={!body.trim() || note.isPending} onClick={() => note.mutate({ caseId, body: body.trim() }, { onSuccess: () => setBody("") })}>
            {t("noteSubmit")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Children({ caseId }: { caseId: string }) {
  const company = useCompany();
  const t = useTranslations("cases");
  const tree = useCaseTree(company.id, caseId);
  const children = tree.data?.children ?? [];
  if (children.length === 0) return null;
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-[21px]">
        <h2 className="text-[15px] font-medium text-foreground">{t("children")}</h2>
        <ul className="flex flex-col gap-1">
          {children.map((child) => (
            <li key={child.case.id} className="flex flex-wrap items-center gap-3 text-[12px]">
              <Link href={`/c/${company.slug}/cases/${child.case.id}`} className="font-mono text-foreground hover:underline">
                {child.case.identifier}
              </Link>
              <span className="text-foreground">{child.case.title}</span>
              <Badge variant={child.case.status === "open" ? "neutral" : "success"}>{t(`status.${child.case.status}`)}</Badge>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function Automation({ caseId }: { caseId: string }) {
  const company = useCompany();
  const t = useTranslations("cases");
  const [open, setOpen] = useState(false);
  const attempts = useCaseAutomation(company.id, caseId, open);
  const retry = useRetryAutomation(company.id);
  const rerun = useRerunStage(company.id);
  return (
    <Card>
      <CardContent className="flex flex-col gap-3 p-[21px]">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-fit text-[15px] font-medium text-foreground">
          {t("automation")}
        </button>
        {open ? (
          <>
            <ul className="flex flex-col gap-1">
              {(attempts.data?.items ?? []).map((attempt) => (
                <li key={attempt.id} className="flex flex-wrap items-center gap-3 text-[12px]">
                  <span className="text-foreground">{t(`outcome.${attempt.outcome}`)}</span>
                  {attempt.stageName ? <Badge variant="neutral">{attempt.stageName}</Badge> : null}
                  {attempt.taskIdentifier ? (
                    <Link href={`/c/${company.slug}/tasks/${attempt.taskIdentifier}`} className="font-mono text-foreground hover:underline">
                      {attempt.taskIdentifier}
                    </Link>
                  ) : null}
                  {attempt.detail ? <span className="text-muted-foreground">{attempt.detail}</span> : null}
                  <div className="flex-1" />
                  {/* Only a failure is retryable: a skip did the right thing and a run already made the task. */}
                  {attempt.outcome === "failed" ? (
                    <Button variant="outline" size="sm" disabled={retry.isPending} onClick={() => retry.mutate({ caseId, executionId: attempt.id })}>
                      {t("retry")}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-2">
              <div className="flex-1" />
              <Button variant="outline" size="sm" disabled={rerun.isPending} onClick={() => rerun.mutate(caseId)}>
                {t("rerun")}
              </Button>
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
