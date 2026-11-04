"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { TaskRelationKind, type TaskDetail, type TaskRelation } from "@hindsight-os/shared";
import { Badge, Button, IconButton, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Skeleton, TaskStatusGlyph } from "@hindsight-os/ui";
import { Link } from "@/i18n/navigation";
import { useCreateRelation, useDeleteRelation, useTasksByIds } from "@/lib/api/tasks";
import { ContextPaneSection, PropertyRow } from "@/components/context-pane";
import { TaskPicker } from "@/components/tasks/task-picker";

/** Spec §5 relations: `blocks` is directional (read from this task's side), `relates_to` and `duplicates` are symmetric. The other task is resolved by id for its identifier. */
/** `bare`: inside another section (the rail's Relationships group) rather than as its own card. */
export function RelationsSection({ task, companyId, slug, bare = false }: { task: TaskDetail; companyId: string; slug: string; bare?: boolean | undefined }) {
  const t = useTranslations("task");
  const tr = useTranslations("tasks.relation");
  const tpick = useTranslations("tasks.picker");
  const create = useCreateRelation(companyId, task.id);
  const remove = useDeleteRelation(companyId);
  const [kind, setKind] = useState<TaskRelationKind>("blocks");
  // The kind and the task box are not on screen until the person asks to add a relation.
  const [adding, setAdding] = useState(false);
  const ts = useTranslations("tasks.status");
  const otherIds = task.relations.map((relation) => (relation.taskId === task.id ? relation.relatedTaskId : relation.taskId));
  const others = useTasksByIds(companyId, otherIds);
  const otherOf = new Map(task.relations.map((relation, index) => [relation.id, others[index]?.data]));
  // The order reads from this task's side: a task that blocks this one is what it waits for, and a task it blocks is what it holds up.
  const waitsFor = task.relations.filter((relation) => relation.kind === "blocks" && relation.relatedTaskId === task.id);
  const holdsUp = task.relations.filter((relation) => relation.kind === "blocks" && relation.taskId === task.id);
  const unordered = task.relations.filter((relation) => relation.kind !== "blocks");

  const removeButton = (relation: TaskRelation, identifier: string | undefined) => (
    <IconButton
      aria-label={identifier ? `${t("removeRelation")} ${identifier}` : t("removeRelation")}
      disabled={remove.isPending}
      onClick={() => remove.mutate(relation.id, { onSuccess: () => toast.success(t("relationRemoved")) })}
    >
      <X />
    </IconButton>
  );

  const order = (label: string, items: TaskRelation[]) =>
    items.length === 0 ? null : (
      <div className="flex flex-col gap-1.5">
        <span className="text-[12px] text-muted-foreground">{label}</span>
        <ul aria-label={label} className="flex flex-col gap-1">
          {items.map((relation) => {
            const other = otherOf.get(relation.id);
            return (
              <li key={relation.id} className="flex items-center gap-2 text-[13px]">
                {other ? (
                  <>
                    <TaskStatusGlyph status={other.status} label="" aria-hidden size="sm" />
                    <Link href={`/c/${slug}/tasks/${other.identifier}`} className="shrink-0 font-mono text-[12px] text-primary hover:underline">
                      {other.identifier}
                    </Link>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{ts(other.status)}</span>
                  </>
                ) : (
                  <Skeleton className="h-4 flex-1" />
                )}
                {removeButton(relation, other?.identifier)}
              </li>
            );
          })}
        </ul>
      </div>
    );

  /*
   * The whole chain, not only the first hop.
   *
   * A blocked task said "Blocked by SMFLOR-5" and stopped there. SMFLOR-5 was itself blocked, and so was the one
   * behind it, so finding the task anybody was actually working on meant opening three pages. The last step is
   * the only one anybody can do anything about, so it is the one worth reading.
   */
  const chain =
    task.blockingChain.length === 0 ? null : (
      <div className="flex flex-col gap-1.5" data-testid="blocking-chain">
        <span className="text-[12px] text-muted-foreground" title={t("waitingOnChainHint")}>
          {t("waitingOnChain")}
        </span>
        <ol className="flex flex-col gap-1">
          {task.blockingChain.map((step) => (
            <li key={step.id} className="flex items-center gap-2 text-[13px]" style={{ paddingLeft: `${(step.depth - 1) * 10}px` }}>
              <Link href={`/c/${slug}/tasks/${step.identifier}`} className="shrink-0 font-mono text-[12px] text-primary hover:underline">
                {step.identifier}
              </Link>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{step.title}</span>
              <Badge variant={step.blocked ? "outline" : "success"}>{step.blocked ? t("chainStopped") : t("chainWorking")}</Badge>
            </li>
          ))}
        </ol>
      </div>
    );

  const body = (
      <div className="flex flex-col gap-3">
        {chain}
        {order(t("waitsFor"), waitsFor)}
        {order(t("holdsUp"), holdsUp)}
        {unordered.length === 0 ? null : (
          <ul className="flex flex-col gap-1.5">
            {unordered.map((relation) => {
              const other = otherOf.get(relation.id);
              return (
                <li key={relation.id} className="flex items-center gap-2 text-[13px]">
                  <Badge variant="outline">{tr(relation.kind)}</Badge>
                  {other ? (
                    <Link href={`/c/${slug}/tasks/${other.identifier}`} className="min-w-0 flex-1 truncate font-mono text-[12px] text-primary hover:underline">
                      {other.identifier}
                    </Link>
                  ) : (
                    <Skeleton className="h-4 flex-1" />
                  )}
                  {removeButton(relation, other?.identifier)}
                </li>
              );
            })}
          </ul>
        )}
        {!adding ? (
          <Button variant="ghost" size="sm" className="h-7 self-start px-1.5 text-[13px] font-normal text-muted-foreground" onClick={() => setAdding(true)}>
            {t("addRelationOpen")}
          </Button>
        ) : (
        <div className="flex flex-col gap-2">
          <Select
            value={kind}
            onValueChange={(value) => {
              const parsed = TaskRelationKind.safeParse(value);
              if (parsed.success) setKind(parsed.data);
            }}
          >
            <SelectTrigger aria-label={t("relationKind")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TaskRelationKind.options.map((option) => (
                <SelectItem key={option} value={option}>
                  {tr(option)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <TaskPicker
            companyId={companyId}
            excludeId={task.id}
            actionLabel={tpick("add")}
            inputLabel={t("addRelation")}
            onPick={(found) => create.mutate({ relatedTaskId: found.id, kind }, { onSuccess: () => { toast.success(t("relationAdded")); setAdding(false); } })}
          />
        </div>
        )}
      </div>
  );
  if (bare) {
    return (
      <PropertyRow label={t("relations")} stacked>
        {body}
      </PropertyRow>
    );
  }
  return <ContextPaneSection title={t("relations")}>{body}</ContextPaneSection>;
}
