"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { RunEvent, TERMINAL_RUN_STATUSES } from "@hindsight-os/shared";
import { queryKeys } from "@/lib/api/keys";

/**
 * A toast when a run stops badly, from whatever page the operator is on.
 *
 * Mounted once per company, consuming the company-wide event stream. Nothing is rendered: this is a listener.
 *
 * **Not a toast for everything, and that is the whole design.** A feed of every event is the same as no feed —
 * it gets ignored, and then a real one is missed. So four rules, each of which removes noise rather than adding
 * reassurance:
 *
 * 1. **A run that ended badly toasts; one that succeeded does not.** Success is the expected case and the
 *    standing signal already showed it was working. There is nothing for the operator to do about a success.
 * 2. **The task on screen stays quiet.** If they are looking at it, the page itself has already told them —
 *    the thread updates and the action strip appears. A toast would be the second notice.
 * 3. **One toast per run.** The stream can redeliver a frame after a reconnect, and the same run arriving twice
 *    reads as two failures.
 * 4. **Nothing from before the page was opened.** The stream replays nothing, and a toast about history is a
 *    notification about something the inbox already holds.
 *
 5. **Only a task the reader is part of** — they created it, they are its human assignee, they have commented
 *    on it, or somebody has mentioned them in it. This one is not here: it is enforced on the server, in the
 *    stream itself (`routes/runs.ts`, `services/task-participation.ts`), so a frame about somebody else's task
 *    never reaches the browser at all. It has to be there — only the server knows who commented on a task this
 *    browser has never opened — and P6a left it out on purpose, because with one seeded operator it could only
 *    ever answer true. P6b's sign-in is what gave it something to say.
 */
export function LiveToasts({ companyId, slug }: { companyId: string; slug: string }) {
  const t = useTranslations("runs.toast");
  const pathname = usePathname();
  /** The path is read through a ref so a navigation does not tear down the stream and lose queued frames. */
  const here = useRef(pathname);
  here.current = pathname;
  const seen = useRef(new Set<string>());
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!companyId) return;
    /**
     * A page with no `EventSource` gets no toasts and nothing else changes.
     *
     * Found by this breaking every test that mounts the sidebar, which is the cheap version of the real failure:
     * `new EventSource` in a runtime that has none throws inside an effect, and React turns that into an
     * uncaught error that takes the page down. A missing notification channel is not a reason for a page not to
     * render — everything a toast says is also on the Overview and in the inbox.
     */
    if (typeof EventSource === "undefined") return;
    const source = new EventSource(`/api/v1/companies/${companyId}/events/stream`);
    const onStatus = (message: MessageEvent<string>) => {
      const parsed = RunEvent.safeParse(JSON.parse(message.data));
      // A frame we cannot read is a frame we say nothing about; the stream is not a place to surface a parse error.
      if (!parsed.success) return;
      const event = parsed.data;
      /*
       * Every status frame refreshes its task: the thread, the runs and the task itself. A comment woke an agent
       * 0.2 seconds after the comment's own refresh, so the task page never saw the run start or its reply land
       * until the person loaded the page again.
       */
      const taskId = typeof event.data.taskId === "string" ? event.data.taskId : null;
      if (taskId) void queryClient.invalidateQueries({ queryKey: queryKeys.task(companyId, taskId) });
      if (typeof event.data.taskIdentifier === "string") void queryClient.invalidateQueries({ queryKey: queryKeys.taskByIdentifier(companyId, event.data.taskIdentifier) });
      const status = String(event.data.status ?? "");
      if (!TERMINAL_RUN_STATUSES.includes(status) || status === "completed") return;
      if (seen.current.has(event.runId)) return;
      seen.current.add(event.runId);

      const identifier = typeof event.data.taskIdentifier === "string" ? event.data.taskIdentifier : null;
      // Rule 2: they are already looking at it.
      if (identifier && here.current.includes(`/tasks/${identifier}`)) return;

      const agent = typeof event.data.agentName === "string" ? event.data.agentName : null;
      const key = status === "cancelled" ? "cancelled" : "failed";
      const title = agent && identifier ? t(`${key}.named`, { agent, task: identifier }) : agent ? t(`${key}.agent`, { agent }) : t(`${key}.plain`);
      toast.warning(title, {
        ...(typeof event.data.taskTitle === "string" && event.data.taskTitle ? { description: event.data.taskTitle } : {}),
        ...(identifier ? { action: { label: t("open"), onClick: () => window.location.assign(`/c/${slug}/tasks/${identifier}`) } } : {}),
      });
    };
    source.addEventListener("status", onStatus as EventListener);
    return () => {
      source.removeEventListener("status", onStatus as EventListener);
      source.close();
    };
  }, [companyId, slug, t, queryClient]);

  return null;
}
