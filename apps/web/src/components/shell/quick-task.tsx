"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, FolderKanban, SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { Actor } from "@hindsight-os/shared";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Identity, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from "@hindsight-os/ui";
import { useAgents } from "@/lib/api/agents";
import { useMe } from "@/lib/api/me";
import { useProjects } from "@/lib/api/projects";
import { useCreateTask } from "@/lib/api/tasks";
import { ActorSelect, decodeActor, encodeActor } from "@/components/actor-select";
import { NewTaskDialog, type NewTaskDefaults } from "@/components/tasks/new-task-dialog";

const NONE = "none";
const ASSIGNEE_KEY = (companyId: string) => `hos-quick-task-assignee:${companyId}`;

function readLastAssignee(companyId: string): Actor | null {
  try {
    const raw = localStorage.getItem(ASSIGNEE_KEY(companyId));
    return raw ? decodeActor(raw) : null;
  } catch {
    return null;
  }
}

/** The first line is the title; whatever follows is the description. One field, so the operator types what they want done and sends. */
export function splitQuickTask(text: string): { title: string; description: string } {
  const trimmed = text.trim();
  const newline = trimmed.indexOf("\n");
  if (newline === -1) return { title: trimmed, description: "" };
  return { title: trimmed.slice(0, newline).trim(), description: trimmed.slice(newline + 1).trim() };
}

/**
 * P9 W4: the quick composer the sidebar's New task opens — and ⌘⇧N from anywhere in a company. One field, a project
 * chip, the assignee (the last one used), Send. Enter sends, Shift+Enter is a newline, and "More options" hands the
 * same words to the full dialog for a goal, a priority, a parent or a due date.
 */
export function QuickTask({ open, onOpenChange, companyId }: { open: boolean; onOpenChange: (open: boolean) => void; companyId: string }) {
  const t = useTranslations("tasks.quick");
  const tt = useTranslations("tasks");
  const td = useTranslations("tasks.newDialog");
  const create = useCreateTask(companyId);
  const projects = useProjects(companyId);
  const agents = useAgents(companyId);
  const me = useMe();
  const [text, setText] = useState("");
  const [projectId, setProjectId] = useState<string | null>(null);
  const [assignee, setAssignee] = useState<Actor | null>(null);
  const [more, setMore] = useState<NewTaskDefaults | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) setAssignee(readLastAssignee(companyId));
  }, [open, companyId]);

  const close = () => {
    setText("");
    setProjectId(null);
    onOpenChange(false);
  };
  const canSend = splitQuickTask(text).title.length > 0 && !create.isPending;
  const send = () => {
    if (!canSend) return;
    const { title, description } = splitQuickTask(text);
    create.mutate(
      { title, description, assignee, projectId, goalId: null, priority: 0, parentTaskId: null, dueDate: null },
      {
        onSuccess: (created) => {
          try {
            localStorage.setItem(ASSIGNEE_KEY(companyId), encodeActor(assignee));
          } catch {}
          toast.success(td("created", { identifier: created.identifier }));
          close();
        },
      },
    );
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };
  const openMore = () => {
    const { title, description } = splitQuickTask(text);
    setMore({ title, description, projectId, assignee });
    onOpenChange(false);
  };
  const agentName = assignee?.kind === "agent" ? (agents.data?.find((a) => a.id === assignee.id)?.name ?? null) : null;

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
        <DialogContent className="top-[20%] max-w-xl translate-y-0 gap-0 p-0" onOpenAutoFocus={() => box.current?.focus()}>
          <DialogTitle className="sr-only">{t("title")}</DialogTitle>
          <DialogDescription className="sr-only">{t("description")}</DialogDescription>
          <form onSubmit={submit} className="flex flex-col">
            <div className="flex items-center gap-2 border-b border-border px-3 py-2">
              <Select value={projectId ?? NONE} onValueChange={(value) => setProjectId(value === NONE ? null : value)}>
                <SelectTrigger aria-label={td("project")} className="h-7 w-auto gap-1.5 border-transparent bg-transparent px-2 text-[12px] shadow-none hover:bg-accent">
                  <FolderKanban className="size-3.5 text-muted-foreground" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{tt("noProject")}</SelectItem>
                  {(projects.data ?? []).map((project) => (
                    <SelectItem key={project.id} value={project.id} description={project.name}>
                      {project.key}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Textarea
              ref={box}
              aria-label={t("field")}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder={t("placeholder")}
              rows={3}
              className="min-h-[88px] resize-none border-0 px-4 py-3 text-[14px] shadow-none focus-visible:ring-0"
            />
            <div className="flex items-center gap-2 border-t border-border px-3 py-2">
              <Button type="button" variant="ghost" size="sm" onClick={openMore}>
                <SlidersHorizontal />
                {t("more")}
              </Button>
              <div className="flex-1" />
              <span className="flex items-center gap-1.5">
                {assignee?.kind === "agent" && agentName ? <Identity id={assignee.id} name={agentName} size="xs" /> : null}
                <ActorSelect ariaLabel={td("assignee")} value={assignee} onChange={setAssignee} agents={agents.data ?? []} person={me.data?.user ?? null} noneLabel={tt("unassigned")} className="h-7 w-auto gap-1 border-transparent bg-transparent px-1.5 text-[12px] shadow-none hover:bg-accent" />
              </span>
              <Button type="submit" size="icon" className="size-8 rounded-full" aria-label={t("send")} disabled={!canSend}>
                <ArrowUp />
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {more ? <NewTaskDialog open onOpenChange={(next) => (next ? null : setMore(null))} companyId={companyId} defaults={more} /> : null}
    </>
  );
}
