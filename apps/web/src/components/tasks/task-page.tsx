"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { FileText, Globe, Link2, ListChecks, Maximize2, Minimize2, MoreHorizontal, Paperclip, PanelRight, Trash2, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { interactionHoldsTask, isRequestWait, type TaskDetail } from "@hindsightai/shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  buttonVariants,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@hindsightai/ui";
import { Link, useRouter } from "@/i18n/navigation";
import { isApiError } from "@/lib/api/client";
import { useMarkTaskRead } from "@/lib/api/inbox";
import { useTaskInteractions } from "@/lib/api/interactions";
import { isLiveStatus, useTaskRuns } from "@/lib/api/runs";
import { useDeleteTask, useTaskByIdentifier } from "@/lib/api/tasks";
import { useAttachableDocuments } from "@/lib/attachable-documents";
import { rememberRecentTask } from "@/lib/recent-tasks";
import { requestedDocuments, requestToReadFirst, type RequestedDocument } from "@/lib/requested-documents";
import { useStickyTop } from "@/lib/use-sticky-top";
import { PageContainer, PageHeader } from "@/components/app-shell";
import { ReasonCard } from "@/components/changes/reason-card";
import { useCompany } from "@/components/company-context";
import { DocumentsPanel } from "@/components/documents/documents-panel";
import { AttachedDocumentsDialog } from "@/components/tasks/attached-documents-dialog";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";
import { PageSkeleton } from "@/components/page-skeleton";
import { PriorityBadge, TaskStatusBadge } from "@/components/task-status-badge";
import { TaskAttachments } from "@/components/tasks/task-attachments";
import { DECISION_APPROVE_ID, DocumentDecisionBar } from "@/components/tasks/document-decision-bar";
import { TaskBrowserPanel } from "@/components/tasks/task-browser-panel";
import { TaskConversation } from "@/components/tasks/task-conversation";
import { useKeptInPlace } from "@/components/tasks/task-requests";
import { SubtasksTab } from "@/components/tasks/subtasks-tab";
import { PartOfCard } from "@/components/tasks/task-part-of";
import { TaskRail } from "@/components/tasks/task-rail";
import { TaskTitle } from "@/components/tasks/task-title";
import { useTaskShownTitle } from "@/components/tasks/held-request";

type Panel = "documents" | "files" | "browser";
const PANELS: readonly Panel[] = ["documents", "files", "browser"];

/** Spec §8 /tasks/[identifier]: resolved through GET .../tasks/by-identifier so the URL carries the task's own name. */
export function TaskPage({ identifier }: { identifier: string }) {
  const company = useCompany();
  const t = useTranslations("task");
  const task = useTaskByIdentifier(company.id, identifier);

  if (task.isPending) return <PageSkeleton />;
  if (isApiError(task.error, "not_found")) {
    return (
      <PageContainer>
        <EmptyState
          icon={ListChecks}
          title={t("notFound")}
          description={t("notFoundHint", { identifier })}
          action={
            <Button variant="outline" asChild>
              <Link href={`/c/${company.slug}/tasks`}>{t("backToTasks")}</Link>
            </Button>
          }
        />
      </PageContainer>
    );
  }
  if (task.error) {
    return (
      <PageContainer>
        <ErrorState error={task.error} onRetry={() => void task.refetch()} />
      </PageContainer>
    );
  }
  // The key starts the page's panel state again when "next waiting" moves the person to another task.
  return <TaskPageContent key={task.data.id} task={task.data} companyId={company.id} slug={company.slug} />;
}

/**
 * P9 W4: a breadcrumb header with the side panels and the overflow menu; the title with its badges; the conversation
 * as the main column with the composer pinned; the rail on the right, hideable. Documents, files and the browser
 * open as sheets so the conversation keeps its width.
 */
function TaskPageContent({ task, companyId, slug }: { task: TaskDetail; companyId: string; slug: string }) {
  // `?tab=browser` lands a person on the live view (the sign-in flow sends them here); null while statically rendered.
  const search = useSearchParams();
  const requestedTab = search?.get("tab") ?? null;
  // Which browser to show, when whoever sent the person here knew: a sign-in opens one among many on that task.
  const requestedBrowser = search?.get("browser") ?? undefined;
  // Which document, when whoever sent the person here knew: a hand-over link on the team dashboard names one.
  const requestedDocument = search?.get("document") ?? undefined;
  const t = useTranslations("task");
  const tn = useTranslations("nav");
  const tst = useTranslations("tasks.status");
  const router = useRouter();
  // A link that names a document opens the documents panel on it, with or without `?tab=`.
  const [panel, setPanel] = useState<Panel | null>(PANELS.includes(requestedTab as Panel) ? (requestedTab as Panel) : requestedDocument ? "documents" : null);
  const [openDocumentId, setOpenDocumentId] = useState(requestedDocument);
  // The open document can take the whole width. The thread then hides until the person narrows it again.
  const [documentWide, setDocumentWide] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const attachable = useAttachableDocuments(companyId, { businessFunctionId: task.businessFunctionId, assignee: task.assignee, enabled: panel === "documents" });
  // A hand-over card in the thread opens its document here. The page stays mounted, so the URL cannot do it.
  const openDocument = (documentId: string) => {
    setOpenDocumentId(documentId);
    setPanel("documents");
    // Below `lg` the panel sits above the thread, far from the hand-over card the person pressed.
    if (window.innerWidth < 1024) sideRef.current?.scrollIntoView({ block: "start" });
  };
  // A request that asks the person to read a document opens the page on that document, from any link.
  const requests = useTaskInteractions(companyId, task.id);
  const linkedDocuments = useMemo(() => requestedDocuments(requests.data ?? []), [requests.data]);
  const readFirst = useMemo(() => requestToReadFirst(requests.data ?? []), [requests.data]);
  // A task that exists only for a held tool call or a held hire shows who wants what, in words.
  const shownTitle = useTaskShownTitle(task, requests.data ?? [], companyId);
  // A question that does not stop its task does not hold it, so the task keeps its own status.
  const waitsOnPerson = (requests.data ?? []).some((request) => request.status === "pending" && interactionHoldsTask(request.payload)) || (task.blockedReason !== null && isRequestWait(task.blockedReason.code));
  const readFirstKey = readFirst ? `${readFirst.request.id}:${readFirst.request.pendingSince}` : null;
  // The request that the person decided in the bar. It waits no more, so no read of the requests gives it. The bar
  // keeps it until another request takes the bar, so the bar says what the person did and the page does not move.
  const [decidedInBar, setDecidedInBar] = useState<{ key: string; requested: RequestedDocument } | null>(null);
  // Issue 4: a request in the bar that the agent withdraws, or that someone else answers, while the person reads it
  // stays in the bar as he last saw it, with its buttons off, until he dismisses it. The bar does not leave the page.
  const barInPlace = useKeptInPlace(companyId, requests.data, (request) => (readFirst && request.id === readFirst.request.id ? readFirst : null));
  const keptInBar = barInPlace.shown.find((entry) => entry.gone !== null) ?? null;
  const inBar = keptInBar?.drawn ?? readFirst ?? decidedInBar?.requested ?? null;
  const inBarKey = keptInBar ? `${keptInBar.drawn.request.id}:${keptInBar.drawn.request.pendingSince}` : (readFirstKey ?? decidedInBar?.key ?? null);
  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!readFirst || openedFor.current === readFirstKey) return;
    openedFor.current = readFirstKey;
    if (requestedTab && requestedTab !== "documents") return;
    setOpenDocumentId(readFirst.documentId);
    setPanel("documents");
  }, [readFirst, readFirstKey, requestedTab]);
  const [railOpen, setRailOpen] = useState(!task.fromSolution?.brief);
  // The rail sticks under the 56 px header, or with its foot at the window's foot when it is taller.
  const sideRef = useRef<HTMLDivElement>(null);
  const sideTop = useStickyTop(sideRef, 56, 16);
  // An open document and the thread sit side by side, and each one scrolls in its own column. The wheel moves the
  // column under the pointer. The foot of each column keeps clear of the decision bar.
  const beside = panel === "documents" ? { top: 56, maxHeight: `calc(100dvh - ${56 + (inBar ? 88 : 16)}px)` } : null;
  const besideClass = "lg:sticky lg:overflow-y-auto lg:overscroll-contain";
  const [confirmDelete, setConfirmDelete] = useState(false);
  const remove = useDeleteTask(companyId, task.id, task.identifier);
  const { mutate: markRead } = useMarkTaskRead(companyId);
  // P2: while a run is live the task refreshes every 5 s, so the status, the sentence, and the thread keep up without the operator touching anything.
  const runs = useTaskRuns(companyId, task.id);
  const live = (runs.data?.items ?? []).some((run) => isLiveStatus(run.status));
  useTaskByIdentifier(companyId, task.identifier, { refetchInterval: 5000, enabled: live });
  // Roadmap P0: opening the task is reading it. `mutate` is stable, so this runs once per task.
  useEffect(() => {
    markRead(task.id);
  }, [markRead, task.id]);
  // P9 W1: opening the task also puts it at the top of the sidebar's recent list.
  useEffect(() => {
    rememberRecentTask(companyId, { identifier: task.identifier, title: task.title });
  }, [companyId, task.identifier, task.title]);

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(done);
    } catch {
      toast.error(t("copyFailed"));
    }
  };
  const panelIcon = { documents: FileText, files: Paperclip, browser: Globe } as const;
  const panelLabel = { documents: t("tabDocuments"), files: t("tabFiles"), browser: t("tabBrowser") } as const;

  return (
    <PageContainer className={readFirst || keptInBar ? "min-h-full" : undefined}>
      {/* The decision bar is last on the page. A keyboard reaches it from here in one step. */}
      {readFirst ? (
        <button type="button" onClick={() => document.getElementById(DECISION_APPROVE_ID)?.focus()} className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-[13px] focus:font-medium focus:shadow-md">
          {t("goToDecision")}
        </button>
      ) : null}
      <PageHeader
        title={tn("tasks")}
        titleHref={`/c/${slug}/tasks`}
        titleIsHeading={false}
        crumbs={[{ label: shownTitle }, { label: task.identifier, mono: true }]}
        actions={
          <>
            {PANELS.map((name) => {
              const Icon = panelIcon[name];
              return (
                <HeaderButton key={name} label={panelLabel[name]} onClick={() => setPanel(name)}>
                  <Icon />
                </HeaderButton>
              );
            })}
            <HeaderButton label={railOpen ? t("hideRail") : t("showRail")} aria-pressed={railOpen} data-active={railOpen} onClick={() => setRailOpen((v) => !v)} className="hidden lg:inline-flex">
              <PanelRight />
            </HeaderButton>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton aria-label={t("moreActions")}>
                  <MoreHorizontal />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void copy(`${window.location.origin}/c/${slug}/tasks/${task.identifier}`, t("linkCopied"))}>
                  <Link2 className="size-4" />
                  {t("copyLink")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void copy(task.identifier, t("identifierCopied"))}>
                  <span className="w-4 text-center font-mono text-[11px]">#</span>
                  {t("copyIdentifier")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => setConfirmDelete(true)} className="text-danger-text focus:text-danger-text">
                  <Trash2 className="size-4" />
                  {t("delete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("deleteHeading", { identifier: task.identifier })}</AlertDialogTitle>
            <AlertDialogDescription>{t("deleteDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => {
                    toast.success(t("deleted", { identifier: task.identifier }));
                    router.push(`/c/${slug}/tasks`);
                  },
                })
              }
            >
              {t("confirmDelete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <div data-testid="task-header" className="flex flex-col gap-2">
        <TaskTitle task={task} companyId={companyId} shown={shownTitle} />
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
          {/* The stored status stays. While a request waits on the person, the page says that instead. */}
          {waitsOnPerson ? (
            <Badge variant="warning" dot title={t("storedStatus", { status: tst(task.status) })}>
              {t("waitingOnYou")}
            </Badge>
          ) : (
            <TaskStatusBadge status={task.status} />
          )}
          <PriorityBadge priority={task.priority} />
        </div>
        {/* The work product this task is a step of: its stage, its tasks, and what done does. Spec 2026-11-03, section 4. */}
        {task.workProduct || task.results?.length ? <PartOfCard task={task} companyId={companyId} slug={slug} /> : null}
        {/* Part 8: the goal this task hangs under, for a task with no work product. */}
        {task.parent && !task.workProduct ? (
          <p data-testid="task-tree-line" className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
            <span className="shrink-0">{t("tree.under")}</span>
            <Link href={`/c/${slug}/tasks/${task.parent.identifier}`} className="flex min-w-0 items-center gap-1.5 hover:underline">
              <span className="shrink-0 font-mono text-primary">{task.parent.identifier}</span>
              <span className="min-w-0 truncate" title={task.parent.title}>
                {task.parent.title}
              </span>
            </Link>
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {/*
          While a document is open, it takes the main column on the left, and the thread stays in view in a column on
          the right. The person came to read the document. The foot keeps clear of the decision bar.
        */}
        <div
          data-testid="task-thread"
          style={beside ?? undefined}
          className={cn("flex min-w-0 flex-col gap-6", beside ? cn(besideClass, "lg:w-[380px] lg:shrink-0 xl:w-[420px]") : "flex-1", beside && documentWide && "lg:hidden")}
        >
          {/* A task that the server opened for the lead shows its reason, and what the team did for it. */}
          {task.reasonKind ? <ReasonCard query={{ taskId: task.id }} leadTaskStamp={task.updatedAt} /> : null}
          {/* Part 8: the steps under this task, with who holds each and where it is. The rail's tab shows the same. */}
          {task.children.length > 0 ? (
            <section aria-labelledby="task-children-heading" className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
              <h2 id="task-children-heading" className="text-[13px] font-medium text-muted-foreground">
                {t("tree.children")}
              </h2>
              <SubtasksTab items={task.children} companyId={companyId} slug={slug} />
            </section>
          ) : null}
          <TaskConversation companyId={companyId} task={task} slug={slug} onOpenDocument={openDocument} requestInBar={readFirst?.request.id ?? inBar?.request.id ?? null} />
        </div>
        {/*
          A deliverable is read beside the work that made it. The document comes first, on the left, and takes the
          width. Closing it gives the thread its column back and the rail returns on the right. Below `lg` the columns
          stack, so an open document comes first and the person lands on it.
        */}
        <div ref={sideRef} data-testid="task-side" style={beside ?? { top: sideTop }} className={cn("min-w-0", beside ? cn(besideClass, "order-first flex-1") : "lg:sticky", panel !== "documents" && !railOpen && "lg:hidden")}>
        {panel === "documents" ? (
          <aside data-testid="task-document-panel" className="flex w-full min-w-0 flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13px] font-medium text-muted-foreground">{panelLabel.documents}</h2>
              <div className="flex items-center gap-1">
                {attachable.pipelineId !== null || task.attachedDocuments.length > 0 ? (
                  <Button variant="outline" size="sm" onClick={() => setAttachOpen(true)}>
                    {t("attached.open")}
                  </Button>
                ) : null}
                <IconButton
                  aria-label={documentWide ? t("documentBesideThread") : t("documentWide")}
                  title={documentWide ? t("documentBesideThread") : t("documentWide")}
                  aria-pressed={documentWide}
                  className="hidden lg:inline-flex"
                  onClick={() => setDocumentWide((wide) => !wide)}
                >
                  {documentWide ? <Minimize2 className="size-4" aria-hidden /> : <Maximize2 className="size-4" aria-hidden />}
                </IconButton>
                <IconButton aria-label={t("closeDocuments")} title={t("closeDocuments")} onClick={() => setPanel(null)}>
                  <X className="size-4" aria-hidden />
                </IconButton>
              </div>
            </div>
            {/* The key starts the panel again when a second card names another document, since the panel reads it once. */}
            <DocumentsPanel key={openDocumentId ?? "none"} ownerKind="task" ownerId={task.id} openDocumentId={openDocumentId} layout="narrow" linked={linkedDocuments} attached={task.attachedDocuments} />
            <AttachedDocumentsDialog open={attachOpen} onOpenChange={setAttachOpen} companyId={companyId} task={task} attachable={attachable} />
          </aside>
        ) : (
          <TaskRail task={task} companyId={companyId} slug={slug} />
        )}
        </div>
      </div>

      {/* Files is a list and the browser is the work itself; neither is read against the thread, so both stay sheets. */}
      <Sheet open={panel !== null && panel !== "documents"} onOpenChange={(open) => (open ? null : setPanel(null))}>
        {/*
          A live browser is the one panel that is the work, not a reference beside it: the Boss signs in on it with
          his own mouse. 672px squeezes a 1280px page into half of itself, so the browser takes the window.
        */}
        <SheetContent side="right" className={cn("w-full overflow-y-auto", panel === "browser" ? "sm:max-w-[min(97vw,1420px)]" : "sm:max-w-2xl")}>
          {panel && panel !== "documents" ? (
            <>
              <SheetHeader>
                <SheetTitle>{panelLabel[panel]}</SheetTitle>
              </SheetHeader>
              <div className="mt-4">
                {panel === "files" ? <TaskAttachments companyId={companyId} taskId={task.id} /> : null}
                {panel === "browser" ? <TaskBrowserPanel companyId={companyId} taskId={task.id} browserId={requestedBrowser} onDone={() => setPanel(null)} /> : null}
              </div>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
      {inBar && inBarKey ? (
        <DocumentDecisionBar
          key={inBarKey}
          requested={inBar}
          companyId={companyId}
          slug={slug}
          businessFunctionId={task.businessFunctionId}
          reading={panel === "documents"}
          onRead={() => openDocument(inBar.documentId)}
          onDecided={() => setDecidedInBar({ key: inBarKey, requested: inBar })}
          gone={keptInBar?.gone ?? null}
          onDismiss={() => (keptInBar ? barInPlace.dismiss(keptInBar.id) : undefined)}
        />
      ) : null}
    </PageContainer>
  );
}

/**
 * P31: a header button with its label at 1280 px and wider. Below that the label hides, and the tooltip says it.
 */
function HeaderButton({ label, children, className, ...props }: { label: string; children: React.ReactNode; className?: string } & React.ButtonHTMLAttributes<HTMLButtonElement> & { "data-active"?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={label} className={cn("h-7 gap-1.5 px-1.5 text-[12px] text-muted-foreground data-[active=true]:bg-accent data-[active=true]:text-foreground", className)} {...props}>
          {children}
          <span className="hidden xl:inline">{label}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent className="xl:hidden">{label}</TooltipContent>
    </Tooltip>
  );
}
