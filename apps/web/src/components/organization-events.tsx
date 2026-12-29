"use client";

import { useEffect, useRef } from "react";
import { hashKey, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { type WorkProductDetail, type TeamList, type ConversationList, OrganizationEvent, ORGANIZATION_EVENT_TYPES, ORGANIZATION_EVENT_VERSION } from "@hindsightai/shared";
import { useRouter } from "@/i18n/navigation";
import { queryKeys } from "@/lib/api/keys";
import { heldTitle } from "@/lib/held-request";
import { queryKeysForEvent } from "@/lib/live/event-keys";
import { emitOrganizationEvent, onOrganizationEvent, setStreamOpen } from "@/lib/live/stream-state";
import { whilePageVisible } from "@/lib/live/while-visible";
import { planToast, RECONNECT_QUIET_MS, ToastGate, type ToastPlan } from "@/lib/live/toast-rules";
import { companyHref, teamHref } from "@/components/nav-items";
import { requestLine, waitingActionKey, withoutTaskKey } from "@/components/teams/waiting-card";

/** The first wait before a reconnect, and the longest. Each failure doubles the wait. */
export const RECONNECT_FIRST_MS = 1_000;
export const RECONNECT_MAX_MS = 30_000;
/** A finish that only left a request says nothing more after the request's own toast. */
const FINISH_AFTER_REQUEST_MS = 60_000;
const FOLD_TOAST_ID = "organization-events-more";

/**
 * Calls `handler` for each live event of the organization on screen.
 *
 * For a component that reacts to an event directly. Most components need nothing: the provider already refreshes
 * the queries each event touches.
 */
export function useOrganizationEvent(handler: (event: OrganizationEvent) => void): void {
  const current = useRef(handler);
  current.current = handler;
  useEffect(() => onOrganizationEvent((event) => current.current(event)), []);
}

/**
 * The one live stream of an organization. Mounted once, beside the rail, on every page of the organization.
 *
 * For each event it refreshes exactly the queries the event touches, so an open page changes within a second.
 * Then it decides a toast by the rules in `toast-rules.ts`. It renders nothing.
 *
 * The stream can drop. The provider reconnects with a doubling wait. While the stream is closed, the queries poll
 * as before. While it is open, they poll once a minute.
 */
export function OrganizationEvents({ companyId, slug }: { companyId: string; slug: string }) {
  const t = useTranslations("live");
  const th = useTranslations("interactions.held");
  const tw = useTranslations("waiting");
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  /** Read through refs, so a navigation does not close the stream and lose its frames. */
  const here = useRef(pathname);
  here.current = pathname;
  const words = useRef({ t, th, tw, router, slug });
  words.current = { t, th, tw, router, slug };

  useEffect(() => {
    if (!companyId) return;
    const openedAt = Date.now();
    const gate = new ToastGate();
    const requestToastAt = new Map<string, number>();
    let quietUntil = 0;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let wait = RECONNECT_FIRST_MS;
    let everOpen = false;
    let wasOpen = false;
    let stopped = false;

    const refreshAll = () => void queryClient.invalidateQueries({ queryKey: queryKeys.company(companyId) });

    const go = (href: string) => words.current.router.push(href);

    const say = (plan: ToastPlan) => {
      const { t, th, tw, slug } = words.current;
      const taskHref = (identifier: string) => `/c/${slug}/tasks/${identifier}`;
      const open = (href: string, label = t("open")) => ({ action: { label, onClick: () => go(href) } });
      switch (plan.kind) {
        case "started":
          toast(t("started", { agent: plan.agent.name, task: plan.task.title }), open(taskHref(plan.task.identifier)));
          return;
        case "finished":
          toast.success(t("finished", { agent: plan.agent.name, task: plan.task.title }), {
            description:
              plan.produced.waiting > 0
                ? t("leftWaiting", { count: plan.produced.waiting })
                : plan.produced.workProducts > 0
                  ? t("leftWorkProducts", { count: plan.produced.workProducts })
                  : t("leftDocuments", { count: plan.produced.documents }),
            ...open(taskHref(plan.task.identifier)),
          });
          return;
        case "stopped": {
          const key = plan.status === "cancelled" ? "cancelled" : "stopped";
          const title = plan.agent && plan.task ? t(`${key}.named`, { agent: plan.agent.name, task: plan.task.title }) : plan.agent ? t(`${key}.agent`, { agent: plan.agent.name }) : t(`${key}.plain`);
          toast.warning(title, plan.task ? open(taskHref(plan.task.identifier)) : {});
          return;
        }
        case "approval": {
          const params = new URLSearchParams({ view: "required", team: plan.teamSlug ?? "", item: plan.threadId });
          toast.info(plan.subject, open(companyHref(slug, `inbox?${params}`), here.current === companyHref(slug, "inbox") ? t("review") : t("openWaiting")));
          return;
        }
        case "waiting": {
          const { request, task, agent } = plan.event;
          const title = request.held ? heldTitle(th, request.held, agent?.name ?? null) : withoutTaskKey(requestLine(request.title), task.identifier, task.title);
          const href = companyHref(slug, `inbox?view=required&item=question:${request.id}`);
          toast.info(t("waits", { kind: request.category, title }), open(href, tw(`action.${waitingActionKey(request)}`)));
          return;
        }
      }
    };

    const notify = (plan: ToastPlan, now: number) => {
      const admitted = gate.admit(plan, now);
      if (admitted.verdict === "show") {
        say(plan);
        return;
      }
      const { t, slug } = words.current;
      const href = companyHref(slug, admitted.request ? "inbox?view=required&team=" : "activity");
      toast(t("more", { count: admitted.count }), { id: FOLD_TOAST_ID, action: { label: admitted.request ? t("openWaiting") : t("openActivity"), onClick: () => go(href) } });
    };

    // The sidebar polls this list even when the event stream is disconnected. Its first snapshot is history.
    const listKey = queryKeys.conversations(companyId);
    const cache = queryClient.getQueryCache();
    const listHash = hashKey(listKey);
    let initialized = false;
    const observeApprovals = (list: ConversationList | undefined) => {
      if (!list) return;
      for (const thread of list.items.flatMap(item => item.kind === "request" ? [item] : item.decisions ?? [])) {
        if (thread.kind !== "request" || !thread.needsAction || !thread.approvalAttemptId) continue;
        if (!gate.firstTime(`approval:${thread.approvalAttemptId}`) || !initialized) continue;
        // The request is already in view on this team or its matching inbox list.
        // Keep alerts for other teams, filtered lists and other function tabs.
        const params = new URLSearchParams(window.location.search);
        if (thread.teamSlug && here.current === teamHref(slug, thread.teamSlug) && !params.has("function")) continue;
        if (here.current === companyHref(slug, "inbox") &&
            ["all", "required"].includes(params.get("view") ?? "all") &&
            (!params.get("team") || params.get("team") === thread.teamSlug) &&
            (!params.has("item") || window.innerWidth >= 768)) continue;
        const alert = () => notify({ kind: "approval", threadId: thread.privateHomeId ?? thread.id, teamSlug: thread.teamSlug, subject: thread.subject }, Date.now());
        const path = here.current;
        const prefix = companyHref(slug, "work/");
        const workId = path.startsWith(prefix) ? path.slice(prefix.length) : "";
        if (workId && !workId.includes("/") && !params.has("revision")) {
          // The Inbox can refresh before the open document. Check that exact
          // work item once, and keep the alert if its review is unavailable.
          const key = queryKeys.workProduct(companyId, workId);
          void queryClient.invalidateQueries({ queryKey: key, exact: true }).then(() => {
            if (stopped) return;
            const work = queryClient.getQueryState<WorkProductDetail>(key);
            if (here.current === path && !new URLSearchParams(window.location.search).has("revision") &&
                work?.status === "success" && work.data?.pendingDocumentReview?.threadId === thread.id) return;
            alert();
          });
          continue;
        }
        alert();
      }
      initialized = true;
    };
    observeApprovals(queryClient.getQueryData<ConversationList>(listKey));
    const unsubscribe = cache.subscribe((change) => {
      if (change.type !== "updated" || change.action.type !== "success" || change.query.queryHash !== listHash) return;
      observeApprovals(queryClient.getQueryData<ConversationList>(listKey));
    });

    const onEvent = (message: MessageEvent<string>) => {
      let raw: unknown;
      try {
        raw = JSON.parse(message.data);
      } catch {
        return;
      }
      // A frame of another version, or one we cannot read, gets no refresh and no toast. Polling still covers it.
      const parsed = OrganizationEvent.safeParse(raw);
      if (!parsed.success || parsed.data.v !== ORGANIZATION_EVENT_VERSION || parsed.data.companyId !== companyId) return;
      const event = parsed.data;
      if (!gate.firstTime(event.id)) return;
      for (const queryKey of queryKeysForEvent(event)) void queryClient.invalidateQueries({ queryKey });
      emitOrganizationEvent(event);

      const now = Date.now();
      const plan = planToast(event, { pathname: here.current, openedAt, quietUntil, now });
      if (event.type === "request.waiting") requestToastAt.set(event.task.id, now);
      if (!plan) return;
      // A resumed run can reuse the task title of the decision just completed.
      if (plan.kind === "started") {
        if (here.current === companyHref(slug, "inbox")) return;
        // The team's Home and active board already show work starting. Keep other teams' alerts.
        const teams = queryClient.getQueryData<TeamList>(queryKeys.teams(companyId));
        const params = new URLSearchParams(window.location.search);
        if (!params.has("function") && !params.has("type") && !params.has("view") &&
            teams?.items.some(team => team.agentIds.includes(plan.agent.id) &&
              (here.current === teamHref(slug, team.slug) || here.current === teamHref(slug, team.slug, "work")))) return;
      }
      // The request's own toast already said it. A finish that left nothing else says nothing more.
      if (plan.kind === "finished" && plan.produced.documents === 0 && plan.produced.workProducts === 0 && now - (requestToastAt.get(plan.task.id) ?? -Infinity) < FINISH_AFTER_REQUEST_MS) return;
      notify(plan, now);
    };

    const connect = () => {
      if (stopped || document.visibilityState === "hidden") return;
      const next = new EventSource(`/api/v1/companies/${companyId}/events/stream`);
      source = next;
      next.onopen = () => {
        if (source !== next) return;
        wait = RECONNECT_FIRST_MS;
        setStreamOpen(true);
        wasOpen = true;
        // A reconnect missed what happened while it was closed. The page reads it again, and the burst stays quiet.
        if (everOpen) {
          quietUntil = Date.now() + RECONNECT_QUIET_MS;
          refreshAll();
        }
        everOpen = true;
      };
      next.onerror = () => {
        if (source !== next) return;
        next.close();
        source = null;
        setStreamOpen(false);
        // The queries were polling once a minute. They poll at their own pace again from now.
        if (wasOpen) refreshAll();
        wasOpen = false;
        if (stopped) return;
        retry = setTimeout(connect, wait);
        wait = Math.min(wait * 2, RECONNECT_MAX_MS);
      };
      for (const type of ORGANIZATION_EVENT_TYPES) next.addEventListener(type, onEvent as EventListener);
    };

    const stopStream = whilePageVisible(() => {
      if (typeof EventSource !== "undefined") connect();
      return disconnect;
    });
    function disconnect() {
      if (retry) clearTimeout(retry);
      if (source) {
        for (const type of ORGANIZATION_EVENT_TYPES) source.removeEventListener(type, onEvent as EventListener);
        source.close();
      }
      source = null;
      wasOpen = false;
      setStreamOpen(false);
    }
    return () => {
      stopped = true;
      unsubscribe();
      stopStream();
    };
  }, [companyId, queryClient]);

  return null;
}
