"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import type { QueuedCommentCreate } from "@hindsight-os/shared";
import { Button, Label, Textarea } from "@hindsight-os/ui";
import { useCreateComment, useQueueComment } from "@/lib/api/tasks";

/**
 * The thread's composer; its button is the task page's one gradient action. While the task has a live run the comment
 * is queued for the next run (steer) or delivered into the current one (interrupt), so the agent never misses it.
 */
export function CommentComposer({ companyId, taskId, liveRun = false }: { companyId: string; taskId: string; liveRun?: boolean | undefined }) {
  const t = useTranslations("task");
  const create = useCreateComment(companyId, taskId);
  const queue = useQueueComment(companyId, taskId);
  const [body, setBody] = useState("");
  const pending = create.isPending || queue.isPending;

  const send = (mode: QueuedCommentCreate["mode"] | null) => {
    const trimmed = body.trim();
    if (!trimmed || pending) return;
    if (mode === null) {
      create.mutate({ body: trimmed }, { onSuccess: () => setBody("") });
      return;
    }
    queue.mutate(
      { body: trimmed, mode },
      {
        onSuccess: () => {
          setBody("");
          toast.success(mode === "steer" ? t("commentQueued") : t("commentInterrupted"));
        },
      },
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    send(liveRun ? "steer" : null);
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-[16px] border border-border bg-card p-[21px]">
      <Label htmlFor="comment-body" className="sr-only">
        {t("composerLabel")}
      </Label>
      <Textarea id="comment-body" value={body} onChange={(event) => setBody(event.target.value)} placeholder={t("composerPlaceholder")} rows={3} />
      <div className="flex justify-end gap-2">
        {liveRun ? (
          <Button type="button" variant="ghost" disabled={!body.trim() || pending} onClick={() => send("interrupt")}>
            {t("interruptComment")}
          </Button>
        ) : null}
        <Button type="submit" variant="gradient" disabled={!body.trim() || pending}>
          {liveRun ? (queue.isPending ? t("queueing") : t("queueComment")) : create.isPending ? t("commenting") : t("comment")}
        </Button>
      </div>
    </form>
  );
}
