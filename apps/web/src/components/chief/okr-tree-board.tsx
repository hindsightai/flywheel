"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { decisionOf, type Assumption, type Finding, type GoalDetail, type GoalTreeNode, type KeyResult } from "@hindsight-os/shared";
import { Badge, badgeVariants, Button, Card, cn, IconButton, SectionLabel } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useAgreeOkr } from "@/lib/api/chief";
import { useGoalTree } from "@/lib/api/goals";
import { usePatchKeyResult, useTreeKeyResults } from "@/lib/api/key-results";
import { DIRECTION_SUFFIX, formatDate, formatKeyResultValue, hasDigit, PERCENT_CAP, steppedTarget } from "@/lib/format";

/**
 * How loudly each decision reads. `as_is` is the quiet case — she kept his words — and `pushed_back` is the one the
 * Boss has to read, because she told him something cannot be done.
 */
const DECISION_TONE = { as_is: "neutral", clarified: "info", scoped: "info", pushed_back: "warning" } as const;

export interface OkrTreeBoardProps {
  /** The root objective as the Chief's one read carries it: the Boss's words, with her decision in the description. */
  goal: GoalDetail;
  /** True from `team_pending` on: the board stops asking "That's right, Chief". */
  agreed: boolean;
  /** The agreed tree at a glance while the Chief composes the team: the objective, the road, the numbers. Nothing else. */
  compact?: boolean | undefined;
  companyId: string;
  /** The evidence her numbers rest on, so a basis chip shows the statement without a second read. */
  findings?: readonly Finding[] | undefined;
  assumptions?: readonly Assumption[] | undefined;
  /** Called when a board action has gone through; the desk uses it to poll briskly for the run it starts. */
  onActed?: (() => void) | undefined;
}

/** Every node that carries numbers: a key result hangs only off a sub-objective with no children of its own. */
export function leavesOf(root: GoalTreeNode): GoalTreeNode[] {
  if (root.children.length === 0) return [root];
  return root.children.flatMap(leavesOf);
}

/**
 * One objective's tree, with every number on its leaves in full.
 *
 * Two reads, because the two shapes answer different questions: the goal tree carries the road and a *summary* per
 * number, and the leaves' own key results carry the basis the board's chip reveals and the measurement behind the
 * *unmeasured* mark. `rootGoalId` is null before she has drafted anything, and then nothing is asked for at all.
 */
export function useObjectiveTree(companyId: string, rootGoalId: string | null) {
  const tree = useGoalTree(companyId, { enabled: rootGoalId !== null });
  const root = (rootGoalId === null ? undefined : tree.data?.roots.find((node) => node.id === rootGoalId)) ?? null;
  const leaves = root ? leavesOf(root) : [];
  const { byGoal } = useTreeKeyResults(
    companyId,
    leaves.map((leaf) => leaf.id),
  );
  return { root, byGoal, all: leaves.flatMap((leaf) => byGoal.get(leaf.id) ?? []) };
}

/**
 * P10b: the board is a tree. One objective in the Boss's words with a badge saying what the Chief did with them,
 * the sub-objectives that are the road to it indented under it with their reason for being there, and the numbers
 * on the leaves — each with what it is for, what it rests on, and the two marks that say nobody is reading it or
 * that the fact under it has moved.
 *
 * The Boss's words are the Boss's words: the title renders verbatim, the badge reports a decision rather than
 * offering alternatives, and the only controls while a draft is on the desk are the target stepper and the one
 * confirmation. Everything else the Boss wants changed is said to the Chief in words, and she redrafts.
 *
 * The tree route carries a summary per node, so the leaves' numbers are read in full (`useTreeKeyResults`): the
 * basis the chip reveals and the measurement behind *unmeasured* are not on a summary.
 */
export function OkrTreeBoard({ goal, agreed, compact = false, companyId, findings = [], assumptions = [], onActed }: OkrTreeBoardProps) {
  const t = useTranslations("chief.tree");
  const { root, byGoal, all } = useObjectiveTree(companyId, goal.id);
  const patch = usePatchKeyResult(companyId);
  const agree = useAgreeOkr(companyId);
  // Owners are agents once the team is hired. The company's agents are one list, fetched only when there is a name to look up.
  const hasAgentOwner = !compact && all.some((kr) => kr.owner?.kind === "agent");
  const agents = useAgents(companyId, { enabled: hasAgentOwner });
  const busy = patch.isPending || agree.isPending;
  const acted = () => onActed?.();
  const decision = decisionOf(goal.description);

  // A number with nobody on it says nothing about an owner; the line appears once a real agent owns it.
  const ownerLine = (kr: KeyResult): string | null => {
    const owner = kr.owner;
    if (!owner || compact) return null;
    const name = owner.kind === "agent" ? agents.data?.find((agent) => agent.id === owner.id)?.name : undefined;
    return name ? t("ownerName", { name }) : null;
  };

  /** What the target rests on, in the words it was recorded in: the fact, the guess, or the Boss's own sentence. */
  const basisStatement = (kr: KeyResult): string | null => {
    const { kind, id, note } = kr.basis;
    if (kind === "boss") return note || null;
    if (id === null) return note || null;
    const row = kind === "finding" ? findings.find((finding) => finding.id === id) : assumptions.find((assumption) => assumption.id === id);
    return row?.statement ?? (note || null);
  };

  const nudge = (kr: KeyResult, direction: -1 | 1) => {
    patch.mutate({ keyResultId: kr.id, patch: { target: steppedTarget(kr.target, kr.unit, direction) } }, { onSuccess: acted });
  };
  const thatsRight = () => agree.mutate(undefined, { onSuccess: acted });

  const numbers = (node: GoalTreeNode) => {
    const rows = byGoal.get(node.id) ?? [];
    if (rows.length === 0) return null;
    return (
      <ul aria-label={t("keyResultsOn", { objective: node.title })} className="ml-4 mt-1 flex flex-col divide-y divide-border/40 border-l border-border/60 pl-4">
        {rows.map((kr) => (
          <li key={kr.id} data-testid="okr-key-result" className={cn("flex items-start justify-between gap-3 first:pt-0 last:pb-0", compact ? "py-1.5" : "py-2")}>
            <div className={cn("flex min-w-0 gap-1", compact ? "flex-wrap items-baseline gap-x-3" : "flex-col")}>
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium leading-[19px] text-foreground">{kr.metric}</span>
                <Badge variant="outline" data-testid="okr-kind" data-kind={kr.kind} title={t(`kindMeans.${kr.kind}`)}>
                  {t(`kind.${kr.kind}`)}
                </Badge>
                {kr.stale ? (
                  <Badge variant="warning" data-testid="okr-stale" title={t("staleMeans")}>
                    {t("stale")}
                  </Badge>
                ) : null}
                {kr.unmeasured ? (
                  <Badge variant="neutral" data-testid="okr-unmeasured" title={t("unmeasuredMeans")}>
                    {t("unmeasured")}
                  </Badge>
                ) : null}
              </span>
              <span className="text-[12px] leading-[17px] tabular-nums text-muted-foreground">
                {t(`progress${DIRECTION_SUFFIX[kr.direction]}`, { current: formatKeyResultValue(kr.current, kr.unit), target: formatKeyResultValue(kr.target, kr.unit), date: formatDate(kr.dueDate) })}
              </span>
              {compact ? null : <BasisChip kind={kr.basis.kind} statement={basisStatement(kr)} />}
              {ownerLine(kr) ? <span className="text-[12px] leading-[17px] text-muted-foreground">{ownerLine(kr)}</span> : null}
            </div>
            {!agreed ? (
              <div className="flex shrink-0 items-center gap-1" role="group" aria-label={kr.metric}>
                <IconButton variant="outline" aria-label={t("lower", { metric: kr.metric })} disabled={busy || kr.target <= 1} onClick={() => nudge(kr, -1)}>
                  <Minus />
                </IconButton>
                <IconButton variant="outline" aria-label={t("raise", { metric: kr.metric })} disabled={busy || (kr.unit === "%" && kr.target >= PERCENT_CAP)} onClick={() => nudge(kr, 1)}>
                  <Plus />
                </IconButton>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    );
  };

  /** One level of the road, indented under its parent by a rule, as the goal tree indents its own. */
  const branch = (nodes: readonly GoalTreeNode[], depth: number): React.ReactNode => (
    <ul
      {...(depth === 0 ? { "aria-label": t("subObjectives") } : {})}
      className={cn("flex flex-col", compact ? "gap-1.5" : "gap-2", depth > 0 && "ml-4 border-l border-border/60 pl-4")}
    >
      {nodes.map((node) => (
        <li key={node.id} data-testid="okr-sub-objective" data-depth={depth} className="flex flex-col">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-[13px] font-medium leading-[19px] text-foreground">{node.title}</span>
            {!compact && node.ownerName ? <span className="text-[12px] leading-[17px] text-muted-foreground">{t("ownerName", { name: node.ownerName })}</span> : null}
          </span>
          {/* A sub-objective's description is its reason for being on the road, in her words and nothing else. */}
          {node.description ? <p className="text-[12px] leading-[17px] text-muted-foreground">{node.description}</p> : null}
          {numbers(node)}
          {node.children.length > 0 ? branch(node.children, depth + 1) : null}
        </li>
      ))}
    </ul>
  );

  return (
    <Card aria-labelledby="okr-board" data-testid="okr-board" data-agreed={agreed} data-compact={compact || undefined} className={cn("flex flex-col p-[17px]", compact ? "gap-2" : "gap-3")}>
      <SectionLabel id="okr-board" action={<Badge variant={agreed ? "success" : "neutral"}>{t(agreed ? "agreed" : "draft")}</Badge>}>
        {t("heading")}
      </SectionLabel>
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 className="text-[15px] font-medium leading-[21px] text-foreground">{goal.title}</h2>
          {decision ? (
            <Badge variant={DECISION_TONE[decision.decision]} data-testid="okr-decision" data-decision={decision.decision} title={t("decisionLabel")}>
              {t(`decision.${decision.decision}`)}
            </Badge>
          ) : null}
        </div>
        {/* What she changed and why, in her words: a report, never an offer. */}
        {decision?.note ? (
          <p data-testid="okr-decision-note" className="text-[12px] leading-[17px] text-muted-foreground">
            {decision.note}
          </p>
        ) : null}
        {!agreed && hasDigit(goal.title) ? (
          <p role="note" data-testid="okr-digit-flag" className="text-[12px] leading-[17px] text-warning">
            {t("digitFlag")}
          </p>
        ) : null}
      </div>
      {root && root.children.length > 0 ? branch(root.children, 0) : null}
      {/* A tree with no children yet (a board drafted before the objective was broken down) still has its numbers. */}
      {root && root.children.length === 0 ? numbers(root) : null}
      {!agreed ? (
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <p className="mr-auto text-[12px] leading-[17px] text-muted-foreground">{t("yourCall")}</p>
          <Button type="button" size="sm" disabled={busy} onClick={thatsRight}>
            {t("agree")}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

/**
 * What a number rests on, as a chip the Boss can read: "fact", "assumption", or "you said". The statement itself is
 * one hover or one click away — a board that printed every source in full would be a bibliography, and a board that
 * hid them would be the thing this release exists to fix.
 *
 * A disclosure rather than a button: the only *controls* on a draft board are the stepper and the confirmation.
 */
function BasisChip({ kind, statement }: { kind: KeyResult["basis"]["kind"]; statement: string | null }) {
  const t = useTranslations("chief.tree");
  const [open, setOpen] = useState(false);
  const words = statement ?? t("basisMissing");
  return (
    <details open={open} data-testid="okr-basis" data-basis={kind} className="min-w-0">
      <summary
        title={words}
        onClick={(event) => {
          event.preventDefault();
          setOpen((current) => !current);
        }}
        className={cn(badgeVariants({ variant: "neutral" }), "w-fit cursor-pointer list-none transition-colors hover:bg-accent [&::-webkit-details-marker]:hidden")}
      >
        {t(`basis.${kind}`)}
      </summary>
      <p data-testid="okr-basis-statement" className="pt-1 text-[12px] leading-[17px] text-muted-foreground">
        {words}
      </p>
    </details>
  );
}
