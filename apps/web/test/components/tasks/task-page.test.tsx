import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { TaskCost, TaskDetail } from "@hindsightai/shared";
import { useRouter } from "@/i18n/navigation";
import { activity, agent, api, artifact, blocked, cmo, comment, company, documentDetail, documentRow, ids, inbox, interaction, liveRun, me, revision, run, runEvent, secondTask, task, taskCost, taskDetail, thread, writer } from "@test/fixtures";
import { apiError, mockFetch, pendingFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { pipelineId, stageIds } from "@/components/pipelines/test-fixtures";
import { workProductDetail, workProductIds, workTask } from "@/components/work-products/test-fixtures";
import { businessFunction, functionIds, rule, team } from "@/components/teams/test-fixtures";
import { leadTask, reasonChanges } from "@/components/changes/test-fixtures";
import { TaskPage } from "../../../src/components/tasks/task-page";

const base = api(`/companies/${ids.company}`);
const at = "2026-10-18T12:00:00.000Z";

/** The by-identifier route answers with the latest state so a PATCH is not undone by the refetch that follows it. */
function liveTask(initial: TaskDetail = taskDetail()) {
  let current = initial;
  const routes: MockRoute[] = [
    { path: `${base}/tasks/by-identifier/ACME-1`, body: () => current },
    {
      method: "PATCH",
      path: `${base}/tasks/${ids.task1}`,
      body: (patch: unknown) => {
        current = { ...current, ...(patch as Partial<TaskDetail>) };
        return task(current);
      },
    },
  ];
  return routes;
}

const shared = (): MockRoute[] => [
  { path: `${base}/tasks/${ids.task1}/thread`, body: thread() },
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
  { method: "PUT", path: `${base}/tasks/${ids.task1}/read`, status: 204 },
  { path: `${base}/tasks/${ids.task1}/runs`, body: { items: [], nextCursor: null } },
  { path: `${base}/tasks/${ids.task1}/runs/elsewhere`, body: { items: [] } },
  { path: new RegExp(`${base}/artifacts\\?taskId=${ids.task1}$`), body: { items: [], groups: [], total: 0 } },
];

const open = () => renderWithProviders(<TaskPage identifier="ACME-1" />, { company: company() });
const row = (rows: HTMLElement[], index: number) => rows[index] as HTMLElement;

describe("TaskPage", () => {
  it("shows a skeleton while loading", () => {
    pendingFetch();
    open();
    expect(screen.getByTestId("page-skeleton")).toBeInTheDocument();
  });

  /** P24: placeholders that fit and say what goes in the box. */
  it("asks for a parent task by example only once the person asks to set one, and has no due date row for a task with none", async () => {
    mockFetch([...shared(), ...liveTask(taskDetail({ dueDate: null }))]);
    open();
    await userEvent.click(await screen.findByRole("button", { name: "None. Set a parent" }));
    const parent = screen.getByLabelText("Parent");
    expect(parent).toHaveAttribute("placeholder", "Parent task, e.g. ACME-3");
    expect(parent).not.toHaveClass("uppercase");
    expect(screen.queryByText("Due date")).toBeNull();
  });

  it("shows a due date the task has", async () => {
    mockFetch([...shared(), ...liveTask(taskDetail({ dueDate: "2026-11-20" }))]);
    open();
    expect(await screen.findByLabelText("Due date")).toHaveValue("2026-11-20");
  });

  /** PRD 4.4: a person moves a scheduled task from its Starts field. The field is in the reader's clock (TZ=UTC in tests). */
  it("shows a Starts field on a scheduled task, and sends the new start time once, when the field loses focus", async () => {
    const calls = mockFetch([...shared(), ...liveTask(taskDetail({ status: "scheduled", startsAt: "2026-11-21T09:00:00.000Z" }))]);
    open();
    const starts = await screen.findByLabelText("Starts");
    expect(starts).toHaveValue("2026-11-21T09:00");
    // Each part the person types is one change event. None of them sends.
    fireEvent.change(starts, { target: { value: "2026-11-23T09:00" } });
    fireEvent.change(starts, { target: { value: "2026-11-23T10:30" } });
    expect(starts).toHaveValue("2026-11-23T10:30");
    expect(calls.filter((call) => call.method === "PATCH")).toEqual([]);
    fireEvent.blur(starts);
    await waitFor(() => expect(calls.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([{ startsAt: "2026-11-23T10:30:00.000Z" }]));
  });

  it("has no Starts field on a task that is not scheduled", async () => {
    mockFetch([...shared(), ...liveTask(taskDetail({ status: "todo", startsAt: null }))]);
    open();
    await screen.findByRole("button", { name: "None. Set a parent" });
    expect(screen.queryByLabelText("Starts")).toBeNull();
  });

  /** P31: four icon-only buttons in the header. Each carries its label at 1280 px and wider, and a tooltip below. */
  it("labels the four header buttons, and gives each a tooltip", async () => {
    mockFetch([...shared(), ...liveTask()]);
    open();
    for (const name of ["Documents", "Files", "Browser", "Hide properties"]) {
      const button = await screen.findByRole("button", { name });
      const label = within(button).getByText(name);
      expect(label).toHaveClass("hidden", "xl:inline");
    }
    await userEvent.hover(screen.getByRole("button", { name: "Files" }));
    expect(await screen.findByRole("tooltip", { name: "Files" })).toBeInTheDocument();
  });

  /** P27: lines from the runtime sat between two comments. Consecutive ones fold into one line that opens. */
  it("folds consecutive runtime lines into one, and opens them on a click", async () => {
    const note = (n: number) => ({ type: "activity" as const, activity: activity({ id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b0${n}`, actor: null, kind: "wake_refused", data: { code: "budget_exhausted" }, createdAt: `2026-10-18T12:1${n}:00.000Z` }) });
    const items = [{ type: "comment" as const, comment: comment() }, note(1), note(2), note(3), { type: "comment" as const, comment: comment({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b09", body: "Second", createdAt: "2026-10-18T12:20:00.000Z" }) }];
    mockFetch([{ path: `${base}/tasks/${ids.task1}/thread`, body: { items } }, ...shared(), ...liveTask()]);
    open();
    const fold = await screen.findByRole("button", { name: "3 runtime notes" });
    expect(screen.queryAllByText(/^The runtime$/)).toHaveLength(0);
    await userEvent.click(fold);
    expect(screen.getAllByText("The runtime")).toHaveLength(3);
  });

  describe("a note or a rule of the person that went to the team lead", () => {
    const reasonPath = `${base}/reason-changes?taskId=${ids.task1}`;
    const asked = (calls: ReturnType<typeof mockFetch>) => calls.filter((call) => call.url.includes("/reason-changes"));

    it("shows the card of the reason at the top of a task that the server opened for the lead", async () => {
      mockFetch([{ path: reasonPath, body: reasonChanges({ leadTask: leadTask({ id: ids.task1, identifier: "ACME-1" }) }) }, ...shared(), ...liveTask(taskDetail({ reasonKind: "note", status: "done" }))]);
      open();
      const card = await screen.findByTestId("reason-card");
      expect(await within(card).findByRole("heading", { level: 2, name: "What the team did with your note" })).toBeInTheDocument();
      expect(within(card).getByText("The skill of the stage Triage says it now.")).toBeInTheDocument();
      // The card is on the page of the lead's task, so it gives no link to that task.
      expect(within(card).queryByRole("link", { name: /Open the task/ })).toBeNull();
      expect(card.compareDocumentPosition(screen.getByTestId("task-description")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("shows no card, and asks for no reason, on a task that is no reason task", async () => {
      const calls = mockFetch([...shared(), ...liveTask()]);
      open();
      await screen.findByTestId("task-description");
      expect(screen.queryByTestId("reason-card")).toBeNull();
      expect(asked(calls)).toEqual([]);
    });

    it("says under a comment what happened to the note, from the thread, and reads the card only when the person opens it", async () => {
      const toLead = comment({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b01", body: "Always show the link." });
      const stayed = comment({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b02", body: "Fix the second line.", createdAt: "2026-10-18T12:20:00.000Z" });
      const plain = comment({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9b03", body: "Thanks.", createdAt: "2026-10-18T12:30:00.000Z" });
      const notePath = `${base}/reason-changes?noteSourceId=${encodeURIComponent(`comment:${toLead.id}`)}`;
      const calls = mockFetch([
        {
          path: `${base}/tasks/${ids.task1}/thread`,
          body: { items: [toLead, stayed, plain].map((item) => ({ type: "comment", comment: item })), notes: [{ commentId: toLead.id, leadTask: { id: ids.task2, identifier: "ACME-7", status: "in_progress" } }, { commentId: stayed.id, leadTask: null }] },
        },
        { path: notePath, body: reasonChanges({ leadTask: leadTask({ status: "in_progress", resolution: null }) }) },
        ...shared(),
        ...liveTask(),
      ]);
      open();
      const first = (await screen.findByText("Always show the link.")).closest("article")!;
      const line = within(first).getByTestId("note-outcome");
      expect(line).toHaveTextContent("This note went to the team lead.");
      expect(within(line).getByRole("link", { name: "ACME-7" })).toHaveAttribute("href", "/c/acme/tasks/ACME-7");
      expect(within(line).getByText("In progress")).toBeInTheDocument();
      const second = screen.getByText("Fix the second line.").closest("article")!;
      expect(within(second).getByTestId("note-outcome")).toHaveTextContent("This note stayed on this task. It changed nothing in how the team works.");
      expect(within(screen.getByText("Thanks.").closest("article")!).queryByTestId("note-outcome")).toBeNull();
      expect(asked(calls)).toEqual([]);

      await userEvent.click(within(line).getByRole("button", { name: "What the team did" }));
      expect(await within(line).findByText("Editor has the task and has not finished it.")).toBeInTheDocument();
      // The words of the person are in the comment above, so the card does not quote them again.
      expect(within(line).queryByText("Put the full link to the preview at the top.")).toBeNull();
      expect(asked(calls).map((call) => call.url)).toEqual([notePath]);
    });
  });

  it("explains an unknown identifier with a way back", async () => {
    mockFetch([...shared(), { path: `${base}/tasks/by-identifier/ACME-1`, status: 404, body: apiError("not_found", "Task not found") }]);
    open();
    expect(await screen.findByText("Task not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to tasks" })).toHaveAttribute("href", "/c/acme/tasks");
  });

  it("renders the thread in order: activity with before and after, then the comment, then the assignment", async () => {
    mockFetch([...shared(), ...liveTask()]);
    open();
    expect(await screen.findByRole("heading", { name: "Write the script" })).toBeInTheDocument();
    const list = await screen.findByRole("list", { name: "Thread" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(await within(row(rows, 0)).findByText("Local Operator")).toBeInTheDocument();
    expect(row(rows, 0)).toHaveTextContent("changed the status");
    expect(within(row(rows, 0)).getByText("Triage")).toBeInTheDocument();
    expect(within(row(rows, 0)).getByText("Todo")).toBeInTheDocument();
    expect(row(rows, 1)).toHaveTextContent("Looks good, ship it.");
    expect(row(rows, 2)).toHaveTextContent("Casey Morgan");
    expect(row(rows, 2)).toHaveTextContent("changed the assignee");
    expect(row(rows, 2)).toHaveTextContent("Unassigned");
    expect(row(rows, 2)).toHaveTextContent("Wren Ito");
  });

  /** The cards an agent hands over sat behind an icon nobody sees. They belong in the thread, where they happened. */
  it("draws a handed-over document in the thread", async () => {
    const handed = artifact({ title: "Battlecard: Mem0", kind: "document", documentId: ids.document });
    mockFetch([
      { path: new RegExp(`${base}/artifacts\\?taskId=${ids.task1}$`), body: { items: [handed], groups: [], total: 1 } },
      ...shared(),
      ...liveTask(),
    ]);
    open();
    const link = await screen.findByRole("link", { name: "Battlecard: Mem0" });
    expect(link).toHaveAttribute("href", expect.stringContaining(`document=${ids.document}`));
    expect(link.closest("li")).toHaveTextContent("Wren Ito handed over");
  });

  describe("the attached documents of a task", () => {
    const docsPath = `${base}/documents`;
    const guide = documentRow({ id: ids.document2, ownerKind: "pipeline", ownerId: pipelineId, key: "style-guide", title: "Style guide", chars: 12000 });
    const facts = documentRow({ id: ids.revision2, ownerKind: "pipeline", ownerId: pipelineId, key: "fact-sheet", title: "Fact sheet", chars: 800 });
    const attachedGuide = { id: guide.id, key: guide.key, title: guide.title, chars: guide.chars, changedOn: "2026-11-20", addedBy: null };
    const routesOf = (detail: ReturnType<typeof taskDetail>): MockRoute[] => [
      ...shared(),
      ...liveTask(detail),
      { path: `${docsPath}?ownerKind=task&ownerId=${ids.task1}`, body: { items: [] } },
      { path: `${docsPath}/${guide.id}`, body: documentDetail({ ...guide, currentRevision: revision({ documentId: guide.id, body: "# Style" }) }) },
      { path: `${base}/teams`, body: { items: [team({ agentIds: [ids.cmo] })] } },
      { path: `${base}/business-functions`, body: { items: [businessFunction({ pipelineId })] } },
      { path: `${docsPath}?ownerKind=pipeline&ownerId=${pipelineId}`, body: { items: [facts, guide] } },
    ];

    it("adds a document and removes a document in the dialog, and sends the new list", async () => {
      const user = userEvent.setup();
      const calls = mockFetch(routesOf(taskDetail({ businessFunctionId: functionIds.shorts, attachedDocuments: [attachedGuide] })));
      open();
      await user.click(await screen.findByRole("button", { name: "Documents" }));
      const panel = await screen.findByTestId("task-document-panel");
      expect(await within(panel).findByRole("button", { name: "Style guide Attached" })).toBeInTheDocument();
      await user.click(within(panel).getByRole("button", { name: "Attach documents" }));
      const dialog = await screen.findByRole("dialog", { name: "Attached documents" });
      expect(await within(dialog).findByRole("checkbox", { name: "Style guide" })).toBeChecked();
      expect(within(dialog).getByRole("checkbox", { name: "Fact sheet" })).not.toBeChecked();
      expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
      await user.click(within(dialog).getByRole("checkbox", { name: "Fact sheet" }));
      await user.click(within(dialog).getByRole("checkbox", { name: "Style guide" }));
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ documentIds: [facts.id] }));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Attached documents saved"));
    });

    it("lists an attached document of another owner, so the person can remove it", async () => {
      const user = userEvent.setup();
      const other = { id: ids.revision1, key: "notes", title: "Notes of the lead", chars: 300, changedOn: "2026-11-20", addedBy: null };
      const calls = mockFetch(routesOf(taskDetail({ attachedDocuments: [other] })));
      globalThis.__hosTestSearch = "tab=documents";
      open();
      const panel = await screen.findByTestId("task-document-panel");
      await user.click(await within(panel).findByRole("button", { name: "Attach documents" }));
      const dialog = await screen.findByRole("dialog", { name: "Attached documents" });
      await user.click(within(dialog).getByRole("checkbox", { name: "Notes of the lead" }));
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ documentIds: [] }));
    });

    it("lists the documents of the function of the assignee for a task with no business function", async () => {
      const user = userEvent.setup();
      const calls = mockFetch(routesOf(taskDetail({ assignee: { kind: "agent", id: ids.cmo } })));
      globalThis.__hosTestSearch = "tab=documents";
      open();
      const panel = await screen.findByTestId("task-document-panel");
      await user.click(await within(panel).findByRole("button", { name: "Attach documents" }));
      const dialog = await screen.findByRole("dialog", { name: "Attached documents" });
      expect(await within(dialog).findByRole("checkbox", { name: "Style guide" })).not.toBeChecked();
      await user.click(within(dialog).getByRole("checkbox", { name: "Fact sheet" }));
      await user.click(within(dialog).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ documentIds: [facts.id] }));
    });

    it("has no button when the task and the team of the assignee have no business function, and the task has no attached document", async () => {
      const calls = mockFetch(routesOf(taskDetail()));
      globalThis.__hosTestSearch = "tab=documents";
      open();
      const panel = await screen.findByTestId("task-document-panel");
      await within(panel).findByText("No documents yet");
      await waitFor(() => expect(calls.some((call) => call.url === `${base}/teams`)).toBe(true));
      await waitFor(() => expect(calls.some((call) => call.url === `${base}/business-functions`)).toBe(true));
      expect(within(panel).queryByRole("button", { name: "Attach documents" })).toBeNull();
    });
  });

  /** A hand-over link names the document it handed over. The page opens on that document, wherever the link was. */
  describe("a hand-over link", () => {
    const docsPath = `${base}/documents`;
    const script = documentRow();
    const battlecard = documentRow({ id: ids.document2, key: "battlecard", title: "Battlecard: Mem0" });
    const documentRoutes = (): MockRoute[] => [
      { path: `${docsPath}?ownerKind=task&ownerId=${ids.task1}`, body: { items: [script, battlecard] } },
      { path: `${docsPath}/${ids.document}`, body: documentDetail() },
      { path: `${docsPath}/${ids.document2}`, body: documentDetail({ ...battlecard, currentRevision: revision({ documentId: ids.document2, body: "# Battlecard\n\nMem0 forgets." }) }) },
    ];
    const shownIn = (panel: HTMLElement, title: string) => within(panel).getByRole("button", { name: title });

    it("opens the documents panel on the document the link names", async () => {
      globalThis.__hosTestSearch = `document=${ids.document2}`;
      mockFetch([...shared(), ...liveTask(), ...documentRoutes()]);
      open();
      const panel = await screen.findByTestId("task-document-panel");
      expect(await within(panel).findByTestId("markdown")).toHaveTextContent("Mem0 forgets.");
      expect(shownIn(panel, "Battlecard: Mem0")).toHaveAttribute("aria-current", "true");
    });

    it("puts the open document first, and the full-width button hides the thread until the person narrows it", async () => {
      const user = userEvent.setup();
      globalThis.__hosTestSearch = `document=${ids.document2}`;
      mockFetch([...shared(), ...liveTask(), ...documentRoutes()]);
      open();
      await screen.findByTestId("task-document-panel");
      expect(screen.getByTestId("task-side")).toHaveClass("order-first");
      expect(screen.getByTestId("task-thread")).not.toHaveClass("lg:hidden");
      // Each column scrolls on its own, at the height of the window under the header.
      for (const id of ["task-side", "task-thread"]) {
        expect(screen.getByTestId(id)).toHaveClass("lg:overflow-y-auto", "lg:overscroll-contain", "lg:sticky");
        expect(screen.getByTestId(id)).toHaveStyle({ top: "56px", maxHeight: "calc(100dvh - 72px)" });
      }
      await user.click(screen.getByRole("button", { name: "Show the document at full width" }));
      expect(screen.getByTestId("task-thread")).toHaveClass("lg:hidden");
      await user.click(screen.getByRole("button", { name: "Show the thread beside the document" }));
      expect(screen.getByTestId("task-thread")).not.toHaveClass("lg:hidden");
    });

    it("opens the panel from a card in the thread, and a second card switches the document", async () => {
      const user = userEvent.setup();
      const first = artifact({ title: "Script", kind: "document", documentId: ids.document });
      const second = artifact({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f41", title: "Battlecard: Mem0", kind: "document", documentId: ids.document2 });
      mockFetch([
        { path: new RegExp(`${base}/artifacts\\?taskId=${ids.task1}$`), body: { items: [first, second], groups: [], total: 2 } },
        ...shared(),
        ...liveTask(),
        ...documentRoutes(),
      ]);
      open();
      const thread = await screen.findByRole("list", { name: "Thread" });
      expect(screen.queryByTestId("task-document-panel")).toBeNull();

      await user.click(await within(thread).findByRole("link", { name: "Script" }));
      const panel = await screen.findByTestId("task-document-panel");
      expect(await within(panel).findByTestId("markdown")).toHaveTextContent("Hook first, then the offer.");

      await user.click(within(thread).getByRole("link", { name: "Battlecard: Mem0" }));
      await waitFor(() => expect(within(panel).getByTestId("markdown")).toHaveTextContent("Mem0 forgets."));
      expect(shownIn(panel, "Battlecard: Mem0")).toHaveAttribute("aria-current", "true");
    });

    /** A pipeline step can hand over a document the pipeline owns. The task owns no documents, but the link still opens it. */
    describe("to a document the task does not own", () => {
      const pipelineId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6f50";
      const pipelineCard = documentRow({ id: ids.document2, ownerKind: "pipeline", ownerId: pipelineId, key: "battlecard-mem0", title: "Battlecard: Mem0" });
      const pipelineRoutes = (): MockRoute[] => [
        { path: `${docsPath}?ownerKind=task&ownerId=${ids.task1}`, body: { items: [] } },
        { path: `${docsPath}/${ids.document2}`, body: documentDetail({ ...pipelineCard, currentRevision: revision({ documentId: ids.document2, body: "# Battlecard\n\nMem0 forgets." }) }) },
      ];

      it("opens it from the link", async () => {
        globalThis.__hosTestSearch = `document=${ids.document2}`;
        mockFetch([...shared(), ...liveTask(), ...pipelineRoutes()]);
        open();
        const panel = await screen.findByTestId("task-document-panel");
        expect(await within(panel).findByTestId("markdown")).toHaveTextContent("Mem0 forgets.");
        expect(within(panel).getByRole("heading", { name: "Battlecard: Mem0" })).toBeInTheDocument();
      });

      it("opens it from the card in the thread", async () => {
        const user = userEvent.setup();
        const card = artifact({ title: "Battlecard: Mem0", kind: "document", documentId: ids.document2 });
        mockFetch([{ path: new RegExp(`${base}/artifacts\\?taskId=${ids.task1}$`), body: { items: [card], groups: [], total: 1 } }, ...shared(), ...liveTask(), ...pipelineRoutes()]);
        open();
        const thread = await screen.findByRole("list", { name: "Thread" });
        await user.click(await within(thread).findByRole("link", { name: "Battlecard: Mem0" }));
        const panel = await screen.findByTestId("task-document-panel");
        expect(await within(panel).findByTestId("markdown")).toHaveTextContent("Mem0 forgets.");
      });
    });
  });

  it("posts a comment and clears the composer", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...shared(), ...liveTask(), { method: "POST", path: `${base}/tasks/${ids.task1}/comments`, body: (body: unknown) => ({ ...comment(), ...(body as object) }) }]);
    open();
    const box = await screen.findByRole("textbox", { name: "Comment" });
    await user.type(box, "On it.");
    await user.click(screen.getByRole("button", { name: "Comment" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST")?.body).toEqual({ body: "On it." }));
    await waitFor(() => expect(box).toHaveValue(""));
  });

  it("edits and deletes the operator's own comment", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      ...shared(),
      ...liveTask(),
      { method: "PATCH", path: `${base}/comments/${ids.comment}`, body: (body: unknown) => ({ ...comment(), ...(body as object), editedAt: at }) },
      { method: "DELETE", path: `${base}/comments/${ids.comment}` },
    ]);
    open();
    await user.click(await screen.findByRole("button", { name: "Edit comment" }));
    const box = screen.getByRole("textbox", { name: "Edit comment" });
    await user.clear(box);
    await user.type(box, "Looks great.");
    await user.click(screen.getByRole("button", { name: "Save comment" }));
    await waitFor(() => expect(calls.find((c) => c.method === "PATCH" && c.url.includes("/comments/"))?.body).toEqual({ body: "Looks great." }));

    await user.click(await screen.findByRole("button", { name: "Delete comment" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete this comment?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete comment" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.url === `${base}/comments/${ids.comment}`)).toBe(true));
  });

  it("changes the status from the context pane and keeps the header in step", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...shared(), ...liveTask()]);
    open();
    await screen.findByRole("heading", { name: "Write the script" });
    await user.click(screen.getByRole("combobox", { name: "Status" }));
    await user.click(await screen.findByRole("option", { name: "In progress" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Task updated"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ status: "in_progress" });
    await waitFor(() => expect(within(screen.getByTestId("task-header")).getByText("In progress")).toBeInTheDocument());
  });

  it("refuses to relate a task to itself", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...shared(), ...liveTask()]);
    open();
    await user.click(await screen.findByRole("button", { name: "Add a relation" }));
    await user.type(screen.getByRole("textbox", { name: "Add relation" }), "ACME-1");
    await user.click(screen.getByRole("button", { name: "Add" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A task can't reference itself");
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  /**
   * The whole chain, not only the first hop.
   *
   * A blocked task said "Blocked by SMFLOR-5" and stopped there. SMFLOR-5 was itself blocked, and so was the one
   * behind it, so finding the task anybody was actually working on meant opening three pages.
   */
  it("draws the chain it is waiting on, deepest last, and marks the one being worked on", async () => {
    const withChain = taskDetail({
      blockingChain: [
        { id: ids.task2, identifier: "ACME-2", title: "Test the pilot map", status: "blocked", depth: 1, assignee: null, blocked: true },
        { id: ids.task3, identifier: "ACME-3", title: "Build the map template", status: "in_progress", depth: 2, assignee: null, blocked: false },
      ],
    });
    mockFetch([...shared(), ...liveTask(withChain)]);
    open();
    const chain = await screen.findByTestId("blocking-chain");
    const steps = within(chain).getAllByRole("listitem");
    expect(steps[0]).toHaveTextContent("ACME-2");
    expect(steps[0]).toHaveTextContent("also stopped");
    // The last one is the only task anybody can do anything about.
    expect(steps[1]).toHaveTextContent("ACME-3");
    expect(steps[1]).toHaveTextContent("being worked on");
    expect(within(chain).getByRole("link", { name: "ACME-3" })).toHaveAttribute("href", "/c/acme/tasks/ACME-3");
  });

  it("draws no chain when nothing is in the way", async () => {
    mockFetch([...shared(), ...liveTask(taskDetail())]);
    open();
    await screen.findByRole("button", { name: "Add a relation" });
    expect(screen.queryByTestId("blocking-chain")).toBeNull();
  });

  it("lists relations with the other task's identifier, adds one by identifier, and removes one", async () => {
    const user = userEvent.setup();
    const withRelation = taskDetail({ relations: [{ id: ids.relation, companyId: ids.company, taskId: ids.task1, relatedTaskId: ids.task2, kind: "blocks", createdAt: at }] });
    const calls = mockFetch([
      ...shared(),
      ...liveTask(withRelation),
      { path: `${base}/tasks/${ids.task2}`, body: { ...secondTask(), parent: null, children: [], relations: [], blockingChain: [], checkout: null, fromSolution: null, origin: null, createdByRunId: null, moves: null, attachedDocuments: [] } },
      { path: `${base}/tasks/by-identifier/ACME-3`, body: taskDetail({ id: ids.task3, identifier: "ACME-3", title: "Book the studio" }) },
      { method: "POST", path: `${base}/tasks/${ids.task1}/relations`, body: { id: ids.activity, companyId: ids.company, taskId: ids.task1, relatedTaskId: ids.task3, kind: "blocks", createdAt: at } },
      { method: "DELETE", path: `${base}/relations/${ids.relation}` },
    ]);
    open();
    expect(await screen.findByRole("link", { name: "ACME-2" })).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
    // The kind and the task box wait for the press.
    expect(screen.queryByRole("textbox", { name: "Add relation" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add a relation" }));
    await user.type(screen.getByRole("textbox", { name: "Add relation" }), "ACME-3");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Relation added"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ relatedTaskId: ids.task3, kind: "blocks" });

    await user.click(screen.getByRole("button", { name: "Remove relation ACME-2" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Relation removed"));
    expect(calls.some((c) => c.method === "DELETE" && c.url === `${base}/relations/${ids.relation}`)).toBe(true);
  });

  /** Recommendation 3: the rail reads the order. Each task this one waits for, and each it holds up, with its status. */
  it("lists what the task waits for and what it holds up, each a link with its status", async () => {
    const detailOf = (t: ReturnType<typeof task>) => ({ ...t, parent: null, children: [], relations: [], blockingChain: [], checkout: null, fromSolution: null, origin: null, createdByRunId: null, moves: null, attachedDocuments: [] });
    const withOrder = taskDetail({
      relations: [
        { id: ids.relation, companyId: ids.company, taskId: ids.task2, relatedTaskId: ids.task1, kind: "blocks", createdAt: at },
        { id: ids.activity2, companyId: ids.company, taskId: ids.task1, relatedTaskId: ids.task3, kind: "blocks", createdAt: at },
      ],
    });
    mockFetch([...shared(), ...liveTask(withOrder), { path: `${base}/tasks/${ids.task2}`, body: detailOf(secondTask()) }, { path: `${base}/tasks/${ids.task3}`, body: detailOf(task({ id: ids.task3, identifier: "ACME-3", title: "Book the studio", status: "done" })) }]);
    open();
    const waits = await screen.findByRole("list", { name: "Waits for" });
    expect(await within(waits).findByRole("link", { name: "ACME-2" })).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
    expect(waits).toHaveTextContent("In review");
    const holds = screen.getByRole("list", { name: "Holds up" });
    expect(await within(holds).findByRole("link", { name: "ACME-3" })).toHaveAttribute("href", "/c/acme/tasks/ACME-3");
    expect(holds).toHaveTextContent("Done");
  });

  it("deletes the task after confirmation and returns to the list", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([...shared(), ...liveTask(), { method: "DELETE", path: `${base}/tasks/${ids.task1}` }]);
    open();
    // P9 W4: deleting is behind the overflow menu, not a button in the header.
    await user.click(await screen.findByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete task" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete ACME-1?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete task" }));
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/tasks"));
    expect(calls.some((c) => c.method === "DELETE" && c.url === `${base}/tasks/${ids.task1}`)).toBe(true);
    expect(toast.success).toHaveBeenCalledWith("ACME-1 deleted");
    await waitFor(() => expect(calls.filter((c) => c.url === `${base}/agents`).length).toBeGreaterThanOrEqual(2)); // the invalidation refetched the rest
    expect(calls.filter((c) => c.method === "GET" && c.url === `${base}/tasks/by-identifier/ACME-1`)).toHaveLength(1); // the deleted task was evicted, not refetched
  });

  it("marks the task read for the inbox when it opens", async () => {
    const calls = mockFetch([...liveTask(), ...shared()]);
    open();
    await screen.findByTestId("task-header");
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.url === `${base}/tasks/${ids.task1}/read`)).toBe(true));
  });

  /**
   * The sentence moved out of the header and into the pinned strip, which is the point of the strip: in the
   * header it scrolled away on any thread longer than a screen, and the operator was left to go and find the
   * remedy on the agent's own page. Here it stays on screen and brings the remedy with it.
   */
  it("says why the task is not moving in the strip that does not scroll, with the remedy attached", async () => {
    mockFetch([...shared(), ...liveTask(taskDetail({ assignee: { kind: "agent", id: ids.writer }, blockedReason: blocked("agent_paused", { agent: "Wren Ito" }) }))]);
    open();
    await screen.findByRole("heading", { name: "Write the script" });
    const strip = await screen.findByTestId("task-action-strip");
    expect(within(strip).getByRole("status")).toHaveTextContent("Wren Ito is paused. Resume the agent to continue.");
    // The consequence, which is what makes the button worth pressing, and the button itself.
    expect(within(strip).getByText("No new runs will start on this task until the agent is resumed.")).toBeInTheDocument();
    expect(within(strip).getByRole("button", { name: "Resume agent" })).toBeInTheDocument();
    // And it is not in the header, where it used to scroll away.
    expect(within(screen.getByTestId("task-header")).queryByRole("status")).not.toBeInTheDocument();
  });

  it("resumes the agent from the strip, without sending the operator to another page", async () => {
    const calls = mockFetch([
      ...shared(),
      ...liveTask(taskDetail({ assignee: { kind: "agent", id: ids.writer }, blockedReason: blocked("agent_paused", { agent: "Wren Ito" }) })),
      { method: "POST", path: api(`/companies/${ids.company}/agents/${ids.writer}/resume`), body: agent({ id: ids.writer, status: "active" }) },
    ]);
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Resume agent" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith(`/agents/${ids.writer}/resume`))).toBe(true));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Agent resumed"));
  });

  it("says the agent is mid-run only while a run on the task is live", async () => {
    const deferred = taskDetail({ assignee: { kind: "agent", id: ids.writer }, blockedReason: blocked("deferred", { agent: "Wren Ito" }) });
    mockFetch([...shared(), ...liveTask(deferred)]);
    const { unmount } = open();
    await screen.findByRole("heading", { name: "Write the script" });
    await screen.findByTestId("thread-end");
    expect(screen.queryByText(/in the middle of a run/)).toBeNull();
    unmount();
    mockFetch([...shared().filter((r) => !String(r.path).endsWith("/runs")), { path: `${base}/tasks/${ids.task1}/runs`, body: { items: [liveRun()], nextCursor: null } }, ...liveTask(deferred)]);
    open();
    const strip = await screen.findByTestId("task-action-strip");
    expect(await within(strip).findByText(/Wren Ito is in the middle of a run on this task/)).toBeInTheDocument();
  });

  it("has one page heading, the task's title", async () => {
    mockFetch([...shared(), ...liveTask()]);
    open();
    await screen.findByRole("heading", { name: "Write the script" });
    expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["Write the script"]);
  });

  /**
   * A stop an operator fixes by changing something keeps the sentence and gets no button, because a button that
   * opened a settings page would be a link pretending to be a remedy.
   */
  it("shows the sentence with no button for a stop that has no one-press fix", async () => {
    mockFetch([...shared(), ...liveTask(taskDetail({ assignee: { kind: "agent", id: ids.writer }, blockedReason: blocked("daily_cost_cap", { agent: "Wren Ito", scope: "agent" }) }))]);
    open();
    const strip = await screen.findByTestId("task-action-strip");
    expect(within(strip).getByRole("status")).toBeInTheDocument();
    expect(within(strip).queryByRole("button", { name: "Resume agent" })).not.toBeInTheDocument();
  });

  /** A setup question opens its task. The live form closes the thread, and the page opens on the top of the form. */
  it("puts a pending request at the end of the thread, above the composer, and opens on its top", async () => {
    const spy = jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const setup = interaction({ title: "Connect YouTube", requestedByAgentId: null, payload: { prompt: "Sign in to YouTube Studio.", details: "", acceptLabel: "I connected it", setup: true } });
    mockFetch([
      ...shared(),
      ...liveTask(taskDetail({ assignee: null, description: "Upload, schedule, comments." })),
      { path: `${base}/tasks/${ids.task1}/interactions`, body: { items: [setup] } },
      { path: `${base}/inbox`, body: inbox() },
    ]);
    open();
    const request = await screen.findByRole("button", { name: "I connected it" });
    const description = await screen.findByText("Upload, schedule, comments.");
    expect(request.compareDocumentPosition(description) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    const move = screen.getByTestId("task-next-move");
    expect(within(move).getByRole("button", { name: "I connected it" })).toBe(request);
    expect(move.compareDocumentPosition(screen.getByRole("textbox", { name: /comment/i })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(spy.mock.instances).toContain(move));
    expect(spy).toHaveBeenLastCalledWith({ block: "start" });
    spy.mockRestore();
    expect(within(screen.getByTestId("task-action-strip")).queryByRole("button", { name: "I connected it" })).toBeNull();
  });

  /** A connect task draws the tools of its kind. "I connected it" moves beside the browser way, so the card drops its own. */
  it("draws the connect panel on a connect task, and the request card loses its own I connected it", async () => {
    const setup = interaction({ title: "Connect web analytics", requestedByAgentId: null, payload: { prompt: "Connect it.", details: "", acceptLabel: "I connected it", rejectLabel: "Skip for now" } });
    const tools = { kind: "web-analytics", label: "Web analytics", tools: [{ identity: "plausibleanalytics", name: "Plausible Analytics", logo: null, connected: false, ways: [{ kind: "browser", signInUrl: "https://plausible.io/login" }] }] };
    mockFetch([
      ...shared(),
      ...liveTask(taskDetail({ assignee: null, setupSlotKey: "analytics" })),
      { path: `${base}/tasks/${ids.task1}/interactions`, body: { items: [setup] } },
      { path: `${base}/tasks/${ids.task1}/connect`, body: { taskId: ids.task1, slotKey: "analytics", label: "Analytics", purpose: "Read the visits.", picked: null, suggested: null, tools, optional: false } },
      { path: `${base}/inbox`, body: inbox() },
    ]);
    open();
    const panel = await screen.findByTestId("connect-panel");
    expect(await within(panel).findByRole("button", { name: "I connected it" })).toBeInTheDocument();
    const card = await screen.findByRole("article", { name: "Connect web analytics" });
    expect(within(card).queryByRole("button", { name: "I connected it" })).toBeNull();
    expect(within(card).getByRole("button", { name: "Skip for now" })).toBeInTheDocument();
  });

  /**
   * Task 3.17: an `approve` request on a deliverable sits at the top of its task. It links to the deliverable's review,
   * and its two buttons answer the request: Approve, and Ask for a change with a note.
   */
  /** A question that does not stop its task. The person answers it. It does not hold the task. */
  describe("the question about a note", () => {
    const card = interaction({
      kind: "questions",
      title: "Placeholder question",
      payload: { questions: [{ id: "applies_to", prompt: "Placeholder", selectionMode: "single", required: true, allowOther: false, options: [{ id: "every", label: "One" }, { id: "only", label: "Two" }] }], noteSourceId: "comment:x", blocksTask: false },
    });

    it("shows the card, and the task keeps its own status", async () => {
      mockFetch([...shared(), ...liveTask(taskDetail()), { path: `${base}/tasks/${ids.task1}/interactions`, body: { items: [card] } }]);
      open();
      expect(await screen.findByText("Placeholder question")).toBeInTheDocument();
      const header = await screen.findByTestId("task-header");
      expect(within(header).queryByText("Waiting on you")).toBeNull();
    });
  });

  describe("a request to approve", () => {
    const held = interaction({
      kind: "approve",
      title: "Send out the Mem0 battlecard",
      payload: { title: "Send out the Mem0 battlecard", detail: "A rule holds every card for you.", effect: { kind: "send_out", taskId: ids.task1 } },
    });
    const routes = (request = held) => [
      ...shared(),
      ...liveTask(taskDetail({ description: "The card body." })),
      { path: `${base}/tasks/${ids.task1}/interactions`, body: { items: [request] } },
      { method: "POST" as const, path: `${base}/interactions/${ids.interaction}/accept`, body: { ...request, status: "accepted" } },
      { method: "POST" as const, path: `${base}/interactions/${ids.interaction}/request-change`, body: { ...request, status: "change_requested", changesRequested: 1 } },
    ];

    it("closes the thread, links to the deliverable and draws its chain", async () => {
      mockFetch(routes());
      open();
      const card = await screen.findByRole("article", { name: "Send out the Mem0 battlecard" });
      expect(card.compareDocumentPosition(await screen.findByText("The card body.")) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
      expect(within(card).getByText("A rule holds every card for you.")).toBeInTheDocument();
      expect(within(card).getByRole("link", { name: "See the deliverable" })).toHaveAttribute("href", `/c/acme/review/ACME-1?request=${ids.interaction}`);
      expect(within(card).getByTestId("approval-chain")).toHaveTextContent("You approve");
    });

    /** 2026-11-30: the page of a first north star showed the title of the page again inside the card. A description that a person wrote on the task still shows. */
    it("shows a proposal of the north star with the description of its task above it and no second title in the card on a wide window", async () => {
      const title = "Set the north star: Site";
      const change = { statement: "More readers", body: "The boss wants readers who buy.", measureKeys: ["readers"] };
      const proposal = interaction({
        kind: "approve",
        title,
        payload: {
          title,
          detail: "The team proposes the first north star of Site.\n\nThe rule says: Ask me before the lead changes the north star.",
          closesTask: true,
          ruleId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac61",
          effect: { kind: "change_north_star", businessFunctionId: ids.functionId, change, agentId: ids.writer, reason: "Readers matter more.", asks: [{ agentId: ids.writer, change, reason: "Readers matter more." }] },
          subject: { kind: "north_star", businessFunctionId: ids.functionId, proposed: { statement: change.statement, body: change.body, measures: [{ key: "readers", name: "Readers" }] }, current: null },
        },
      });
      mockFetch([...shared(), ...liveTask(taskDetail({ title, description: "Read my note on the second answer first." })), { path: `${base}/tasks/${ids.task1}/interactions`, body: { items: [proposal] } }]);
      open();
      const card = await screen.findByRole("article", { name: title });
      expect(within(card).getByTestId("north-star-body")).toHaveTextContent("The boss wants readers who buy.");
      expect(within(card).getByRole("heading", { name: title })).toHaveClass("lg:hidden");
      expect(await screen.findByTestId("task-description")).toHaveTextContent("Read my note on the second answer first.");
    });

    /** 2026-11-30: the words of the server about the request showed above the card of a north star under the name of the lead. */
    it("shows no description above a proposal of the north star while the description is the words the server wrote for the request", async () => {
      const title = "Set the north star: Site";
      const detail = "The team proposes the first north star of Site.\n\nThe rule says: Ask me before the lead changes the north star.";
      const change = { statement: "More readers", body: "The boss wants readers who buy.", measureKeys: ["readers"] };
      const proposal = interaction({
        kind: "approve",
        title,
        payload: {
          title,
          detail,
          closesTask: true,
          ruleId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3eac61",
          effect: { kind: "change_north_star", businessFunctionId: ids.functionId, change, agentId: ids.writer, reason: "Readers matter more.", asks: [{ agentId: ids.writer, change, reason: "Readers matter more." }] },
          subject: { kind: "north_star", businessFunctionId: ids.functionId, proposed: { statement: change.statement, body: change.body, measures: [{ key: "readers", name: "Readers" }] }, current: null },
        },
      });
      mockFetch([...shared(), ...liveTask(taskDetail({ title, description: detail })), { path: `${base}/tasks/${ids.task1}/interactions`, body: { items: [proposal] } }]);
      open();
      const card = await screen.findByRole("article", { name: title });
      expect(within(card).getByTestId("north-star-body")).toHaveTextContent("The boss wants readers who buy.");
      expect(screen.queryByTestId("task-description")).not.toBeInTheDocument();
      expect(screen.queryByText(/The team proposes the first north star/)).not.toBeInTheDocument();
    });

    it("approves the request", async () => {
      const calls = mockFetch(routes());
      const user = userEvent.setup();
      open();
      const card = await screen.findByRole("article", { name: "Send out the Mem0 battlecard" });
      await user.click(within(card).getByRole("button", { name: "Approve" }));
      await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/interactions/${ids.interaction}/accept`))).toBe(true));
    });

    it("asks for a change with a note", async () => {
      const calls = mockFetch(routes());
      const user = userEvent.setup();
      open();
      const card = await screen.findByRole("article", { name: "Send out the Mem0 battlecard" });
      await user.click(within(card).getByRole("button", { name: "Ask for a change" }));
      const send = within(card).getByRole("button", { name: "Send it back" });
      expect(send).toBeDisabled();
      await user.type(within(card).getByRole("textbox", { name: "What to change" }), "Name the pricing date.");
      await user.click(send);
      await waitFor(() => expect(calls.some((call) => call.url.endsWith(`/interactions/${ids.interaction}/request-change`))).toBe(true));
      expect(calls.find((call) => call.url.endsWith("/request-change"))?.body).toEqual({ note: "Name the pricing date." });
    });

    /** A held tool call runs as it was sealed. The person declines it. Nobody can change it. */
    it("offers Decline in place of Ask for a change on a held tool call", async () => {
      mockFetch(routes(interaction({ kind: "approve", title: "Approve notion__create_page", payload: { title: "Approve notion__create_page", effect: { kind: "run_tool_call", toolActionRequestId: ids.actionRequest } } })));
      open();
      const card = await screen.findByRole("article", { name: "Approve notion__create_page" });
      expect(within(card).getByRole("button", { name: "Decline" })).toBeInTheDocument();
      expect(within(card).queryByRole("button", { name: "Ask for a change" })).toBeNull();
      expect(within(card).queryByRole("link", { name: "See the deliverable" })).toBeNull();
    });
  });

  /** Nothing to act on is no strip at all, which is what makes a pinned element tolerable. */
  it("shows no strip on a task with nothing stopping it and nothing to answer", async () => {
    mockFetch([...shared(), ...liveTask(taskDetail({ blockedReason: null }))]);
    open();
    await screen.findByRole("heading", { name: "Write the script" });
    const strip = screen.getByTestId("task-action-strip");
    // The container is always rendered; `empty:hidden` is what makes it invisible, so the assertion is on content.
    expect(strip).toBeEmptyDOMElement();
  });

  it("shows the live run in the thread and queues the composer's comment for the next run", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      ...shared().filter((r) => !String(r.path).endsWith("/runs")),
      ...liveTask(taskDetail({ status: "in_progress" })),
      { path: `${base}/tasks/${ids.task1}/runs`, body: { items: [liveRun()], nextCursor: null } },
      { path: new RegExp(`${base}/runs/${ids.run1}/events`), body: { items: [], nextAfter: null } },
      { method: "POST", path: `${base}/tasks/${ids.task1}/queued-comments`, body: (body: unknown) => ({ id: ids.comment, taskId: ids.task1, author: { kind: "user", id: ids.operator }, body: (body as { body: string }).body, mode: (body as { mode: string }).mode, position: 1, status: "queued", deliveredRunId: null, createdAt: at }) },
    ]);
    open();
    const list = await screen.findByRole("list", { name: "Thread" });
    expect(await within(list).findByRole("article", { name: "Wren Ito is working" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Interrupt and send" })).toBeNull();
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "Shorter, please.");
    await user.click(screen.getByRole("button", { name: "Queue for the next run" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Comment queued for the next run"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ body: "Shorter, please.", mode: "steer" });
    await user.type(screen.getByRole("textbox", { name: "Comment" }), "Stop and read this.");
    await user.click(screen.getByRole("button", { name: "Interrupt and send" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(2));
    expect(calls.filter((c) => c.method === "POST")[1]?.body).toEqual({ body: "Stop and read this.", mode: "interrupt" });
  });

  /** The person's rule: a click to review lands on the thing to review, with the decision in view. */
  describe("a request to accept a plan", () => {
    const planBody = "# The plan\n\nThe first line of the plan.\n\n## The team\n\n- **Wren Ito** (`writer`). Owns the plan.\n- **Researcher** (`researcher`). Picks the terms.\n- **Reviewer** (`reviewer`). Reads every draft.\n\n## What good looks like\n\nThree pages a week.\n\n## Risks we watch\n\nA page goes stale.";
    const plan = (status: "pending" | "accepted" = "pending") =>
      interaction({
        kind: "approve",
        status,
        title: "Accept the plan of SEO content",
        payload: {
          title: "Accept the plan of SEO content",
          detail: "Revision 2. Nobody is hired before you accept it.",
          effect: { kind: "accept_plan", businessFunctionId: ids.task2, documentId: ids.document2, revisionId: ids.revision2 },
          subject: { kind: "plan", businessFunctionId: ids.task2, documentId: ids.document2, revisionNumber: 2, title: "Plan", body: planBody, previousBody: "# The plan\n\nAn older line.", previousRevisionNumber: 1, northStar: { statement: "More readers find the site.", body: null, measures: [{ key: "clicks", name: "Clicks from search" }] }, hires: [{ role: "researcher", name: "Researcher" }, { role: "reviewer", name: "Reviewer" }] },
        },
      });
    const routes = (request = plan()) => [
      ...shared().filter((r) => !String(r.path).includes(`/tasks/${ids.task1}/interactions`)),
      ...liveTask(taskDetail({ description: "Write it." })),
      { path: `${base}/tasks/${ids.task1}/interactions`, body: { items: [request] } },
      { method: "POST" as const, path: `${base}/interactions/${ids.interaction}/accept`, body: { ...request, status: "accepted" } },
      { method: "POST" as const, path: `${base}/interactions/${ids.interaction}/request-change`, body: { ...request, status: "change_requested", changesRequested: 1 } },
      { path: `${base}/documents?ownerKind=task&ownerId=${ids.task1}`, body: { items: [] } },
      { path: `${base}/documents/${ids.document2}`, body: documentDetail({ id: ids.document2, title: "Plan", currentRevision: revision({ documentId: ids.document2, body: "# The later revision" }) }) },
      { path: `${base}/rules?businessFunctionId=${ids.task2}`, body: { items: [] } },
    ];

    it("names the agents the lead said it hires next, and says that no rule asks the person first", async () => {
      mockFetch(routes());
      open();
      const bar = await screen.findByTestId("decision-bar");
      expect(within(bar).getByRole("button", { name: "Accept the plan" })).toBeInTheDocument();
      expect(await within(bar).findByText("Revision 2. Next the team lead hires Researcher and Reviewer. No rule asks you first, so each hire starts at once.")).toBeInTheDocument();
    });

    it("says each hire comes back as its own approval when a rule holds hires", async () => {
      const held = rule({ act: "hire_agent", businessFunctionId: ids.task2, text: "Ask me before you hire anyone." });
      mockFetch([...routes().filter((r) => !String(r.path).includes("/rules")), { path: `${base}/rules?businessFunctionId=${ids.task2}`, body: { items: [held] } }]);
      open();
      const bar = await screen.findByTestId("decision-bar");
      expect(await within(bar).findByText("Revision 2. Next the team lead hires Researcher and Reviewer. Each hire comes back to you as its own approval.")).toBeInTheDocument();
    });

    it("gives no revision number on the first plan that the boss sees, also when the lead wrote it 2 times", async () => {
      const request = plan();
      const subject = { ...(request.payload as { subject: Record<string, unknown> }).subject, previousBody: null, previousRevisionNumber: null };
      mockFetch(routes({ ...request, payload: { ...(request.payload as object), subject } }));
      open();
      const bar = await screen.findByTestId("decision-bar");
      expect(await within(bar).findByText("Next the team lead hires Researcher and Reviewer. No rule asks you first, so each hire starts at once.")).toBeInTheDocument();
      expect(bar).not.toHaveTextContent("Revision 2");
    });

    it("reads no hire from the text of the plan when the lead gave no list", async () => {
      const request = plan();
      const subject = { ...(request.payload as { subject: Record<string, unknown> }).subject, hires: [] };
      mockFetch(routes({ ...request, payload: { ...(request.payload as object), subject } }));
      open();
      const bar = await screen.findByTestId("decision-bar");
      expect(await within(bar).findByText("Revision 2. The team lead listed no agent to hire. No rule asks you first, so each hire starts at once.")).toBeInTheDocument();
    });

    it("shows its own error in the bar when the accept fails", async () => {
      mockFetch([...routes().filter((r) => !String(r.path).endsWith("/accept")), { method: "POST" as const, path: `${base}/interactions/${ids.interaction}/accept`, status: 409, body: apiError("conflict", "The request was already answered.") }]);
      const user = userEvent.setup();
      open();
      const bar = await screen.findByTestId("decision-bar");
      await user.click(within(bar).getByRole("button", { name: "Accept the plan" }));
      expect(await within(bar).findByRole("alert")).toHaveTextContent("The request was already answered.");
    });

    it("asks for the note with the placeholder that says who reads it", async () => {
      mockFetch(routes());
      const user = userEvent.setup();
      open();
      await user.click(await screen.findByRole("button", { name: "Ask for a change" }));
      expect(screen.getByRole("textbox", { name: "What to change" })).toHaveAttribute("placeholder", "Say what to change. The agent reads this.");
    });

    it("opens the task with the plan expanded in the panel and listed there, and the buttons in the bar", async () => {
      globalThis.__hosTestSearch = `document=${ids.document2}`;
      mockFetch(routes());
      open();
      const panel = await screen.findByTestId("task-document-panel");
      // One document needs no list: the panel opens straight on it.
      expect(within(panel).queryByRole("navigation", { name: "Documents" })).toBeNull();
      const subject = await within(panel).findByTestId("plan-subject");
      expect(within(subject).getByText("The plan, revision 2")).toBeInTheDocument();
      expect(within(subject).getByText(/The first line of the plan\./)).toBeInTheDocument();
      const bar = screen.getByTestId("decision-bar");
      expect(bar).toHaveClass("sticky", "bottom-0");
      expect(within(bar).getByText("Accept the plan of SEO content")).toBeInTheDocument();
      expect(within(bar).getByRole("button", { name: "Accept the plan" })).toBeInTheDocument();
      expect(within(bar).getByRole("button", { name: "Ask for a change" })).toBeInTheDocument();
    });

    it("shows the task as waiting on the person while the request waits, and keeps the stored status", async () => {
      mockFetch(routes());
      open();
      const header = await screen.findByTestId("task-header");
      expect(await within(header).findByText("Waiting on you")).toBeInTheDocument();
      expect(within(header).queryByText("To do")).toBeNull();
    });

    it("reads the plan with no list of one document, no second plan heading, and an index of its headings", async () => {
      mockFetch(routes());
      open();
      const panel = await screen.findByTestId("task-document-panel");
      const subject = await within(panel).findByTestId("plan-subject");
      expect(within(panel).queryByRole("navigation", { name: "Documents" })).toBeNull();
      // The act line sits in the card header, and the body's own title is not drawn again.
      expect(within(subject).getByTestId("approval-act")).toHaveTextContent("Accept revision 2 of the plan.");
      expect(within(subject).queryByRole("heading", { name: "The plan" })).toBeNull();
      const index = within(subject).getByRole("navigation", { name: "Headings of the plan" });
      expect(within(index).getByRole("link", { name: "The team" })).toHaveAttribute("href", expect.stringMatching(/^#plan-/));
      expect(within(subject).getByRole("heading", { name: "The team" })).toBeInTheDocument();
    });

    it("lets a keyboard reach Accept the plan from the top of the page in one step", async () => {
      mockFetch(routes());
      const user = userEvent.setup();
      open();
      await screen.findByTestId("plan-subject");
      await user.click(screen.getByRole("button", { name: "Go to the decision" }));
      expect(within(screen.getByTestId("decision-bar")).getByRole("button", { name: "Accept the plan" })).toHaveFocus();
    });

    it("drops the hire line while the note is open, so the note covers less of the plan", async () => {
      mockFetch(routes());
      const user = userEvent.setup();
      open();
      const bar = await screen.findByTestId("decision-bar");
      await within(bar).findByText(/Next the team lead hires/);
      await user.click(within(bar).getByRole("button", { name: "Ask for a change" }));
      expect(within(bar).queryByText(/Next the team lead hires/)).toBeNull();
      expect(within(bar).getByRole("textbox", { name: "What to change" })).toHaveAttribute("rows", "2");
    });

    it("shows the revision the request asks about, and no second copy of the buttons", async () => {
      mockFetch(routes());
      open();
      const panel = await screen.findByTestId("task-document-panel");
      await within(panel).findByTestId("plan-subject");
      expect(within(panel).queryByText(/The later revision/)).toBeNull();
      expect(within(panel).queryByRole("button", { name: "Edit" })).toBeNull();
      expect(screen.getAllByRole("button", { name: "Accept the plan" })).toHaveLength(1);
      expect(screen.queryByRole("article", { name: "Accept the plan of SEO content" })).toBeNull();
    });

    it("opens the panel from a link that names no document", async () => {
      mockFetch(routes());
      open();
      expect(await screen.findByTestId("plan-subject")).toBeInTheDocument();
    });

    it("does not scroll to the end of the thread while the person reads the plan", async () => {
      const spy = jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
      mockFetch(routes());
      open();
      await screen.findByTestId("plan-subject");
      await screen.findByTestId("thread-end");
      expect(spy.mock.instances).not.toContain(screen.getByTestId("thread-end"));
      spy.mockRestore();
    });

    it("approves, stays on the task and says what the person did", async () => {
      const calls = mockFetch(routes());
      const user = userEvent.setup();
      open();
      await user.click(await screen.findByRole("button", { name: "Accept the plan" }));
      await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/accept"))).toBe(true));
      expect(await screen.findByTestId("decided-bar")).toHaveTextContent("You approved it.");
      expect(useRouter().push).not.toHaveBeenCalled();
    });

    /** The first run of a real lead, 2026-11-30: after the accept the bar went, the page moved to the end of the thread, and the plan was out of view. */
    it("keeps the bar that says what the person did, keeps the plan open and does not move the page when the request reads accepted", async () => {
      let status: "pending" | "accepted" = "pending";
      const spy = jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
      const calls = mockFetch([
        { path: `${base}/tasks/${ids.task1}/interactions`, body: () => ({ items: [plan(status)] }) },
        {
          method: "POST" as const,
          path: `${base}/interactions/${ids.interaction}/accept`,
          body: () => {
            status = "accepted";
            return plan("accepted");
          },
        },
        ...routes(),
      ]);
      const user = userEvent.setup();
      open();
      await user.click(await screen.findByRole("button", { name: "Accept the plan" }));
      // The page reads the requests again after the accept, and the request now reads accepted.
      await waitFor(() => expect(calls.slice(calls.findIndex((call) => call.url.endsWith("/accept")) + 1).some((call) => call.method === "GET" && call.url.endsWith(`/tasks/${ids.task1}/interactions`))).toBe(true));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Accept the plan" })).toBeNull());
      expect(screen.getByTestId("decided-bar")).toHaveTextContent("You approved it.");
      expect(screen.getByTestId("task-document-panel")).toBeInTheDocument();
      expect(spy.mock.instances).not.toContain(screen.getByTestId("thread-end"));
      spy.mockRestore();
    });

    it("asks for a change with a note in the bar", async () => {
      const calls = mockFetch(routes());
      const user = userEvent.setup();
      open();
      await user.click(await screen.findByRole("button", { name: "Ask for a change" }));
      await user.type(screen.getByRole("textbox", { name: "What to change" }), "Name the budget.");
      await user.click(screen.getByRole("button", { name: "Send it back" }));
      await waitFor(() => expect(calls.find((call) => call.url.endsWith("/request-change"))?.body).toEqual({ note: "Name the budget." }));
    });

    it("keeps the plan in the panel after the person accepts it, as the document it is", async () => {
      mockFetch(routes(plan("accepted")));
      open();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Documents" }));
      const panel = await screen.findByTestId("task-document-panel");
      expect(await within(panel).findByText(/The later revision/)).toBeInTheDocument();
    });
  });

  /** The thread keeps the record of what was answered. A pending request has no row in it, because its form closes it. */
  describe("the record in the thread", () => {
    const question = (status: "pending" | "answered") => interaction({ kind: "questions", status, title: "Which pages name the price?", result: status === "answered" ? { answers: [] } : null, payload: { questions: [{ id: "q1", prompt: "Which pages name the price?", selectionMode: "single", required: true, allowOther: true, options: [] }] } });
    const thread = (items: object[], requests: object[]) => [
      ...shared().filter((r) => !String(r.path).endsWith("/thread") && !String(r.path).includes(`/tasks/${ids.task1}/interactions`)),
      ...liveTask(),
      { path: `${base}/tasks/${ids.task1}/thread`, body: { items } },
      { path: `${base}/tasks/${ids.task1}/interactions`, body: { items: requests } },
    ];

    it("draws one form for a pending request, and no read-only copy", async () => {
      const pending = question("pending");
      mockFetch(thread([{ type: "interaction", interaction: pending }], [pending]));
      open();
      expect(await screen.findByRole("button", { name: "Submit" })).toBeInTheDocument();
      expect(screen.getAllByRole("article", { name: "Which pages name the price?" })).toHaveLength(1);
    });

    it("keeps an answered request in the thread", async () => {
      const answered = question("answered");
      mockFetch(thread([{ type: "interaction", interaction: answered }], [answered]));
      open();
      expect(await screen.findByRole("article", { name: "Which pages name the price?" })).toHaveTextContent("You answered");
      expect(screen.queryByRole("button", { name: "Submit" })).toBeNull();
    });

    it("drops the lines that only repeat a wait on a person, and keeps a failure's sentence", async () => {
      const waited = activity({ id: ids.comment, actor: null, kind: "blocked", data: { code: "approval_pending", params: { agent: "Editor", title: "Accept it" } } });
      const released = activity({ id: ids.task3, actor: null, kind: "unblocked", data: { code: "approval_pending" } });
      const failed = activity({ id: ids.task2, actor: null, kind: "blocked", data: { code: "adapter_failed", params: { detail: "no tool", retryAt: "noon" } } });
      mockFetch(thread([waited, released, failed].map((row) => ({ type: "activity", activity: row })), []));
      open();
      expect(await screen.findByText(/could not continue/)).toBeInTheDocument();
      expect(screen.getByText(/The last run could not start: no tool\./)).toBeInTheDocument();
      expect(screen.queryByText(/waiting for you to approve/)).toBeNull();
      expect(screen.queryByText(/is moving again/)).toBeNull();
    });

    it("keeps no line that says the agent is mid-run, which is false once the run ends", async () => {
      const queued = activity({ id: ids.comment, actor: null, kind: "blocked", data: { code: "deferred", params: { agent: "Editor" } } });
      const failed = activity({ id: ids.task2, actor: null, kind: "blocked", data: { code: "adapter_failed", params: { detail: "no tool", retryAt: "noon" } } });
      mockFetch(thread([queued, failed].map((row) => ({ type: "activity", activity: row })), []));
      open();
      expect(await screen.findByText(/The last run could not start: no tool\./)).toBeInTheDocument();
      expect(screen.queryByText(/in the middle of a run/)).toBeNull();
    });
  });

  /** P9 W4: the task reads as a conversation — the description opens it, each turn carries its author, the rail is grouped. */
  describe("as a conversation", () => {
    it("opens with the description as the creator's first turn, and names the assignee in the composer", async () => {
      mockFetch([...shared(), ...liveTask(taskDetail({ description: "Make it **short**." }))]);
      open();
      const description = await screen.findByRole("article", { name: "Description" });
      expect(await within(description).findByText("Local Operator")).toBeInTheDocument();
      expect(within(description).getByTestId("markdown")).toHaveTextContent("Make it **short**.");
      // The breadcrumb: the section links back, then the title, then the identifier.
      const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
      expect(within(crumbs).getByRole("link", { name: "Tasks" })).toHaveAttribute("href", "/c/acme/tasks");
      expect(within(crumbs).getByText("ACME-1")).toBeInTheDocument();
      expect(await screen.findByPlaceholderText("Message Wren Ito. Say what you want done.")).toBeInTheDocument();
    });

    /** B15: a comment with no author is text the product wrote. It reads as the product, with the product's mark. */
    it("signs a comment with no author as Flywheel, with the system mark", async () => {
      mockFetch([
        ...shared().filter((r) => !String(r.path).endsWith("/thread")),
        ...liveTask(),
        { path: `${base}/tasks/${ids.task1}/thread`, body: { items: [{ type: "comment", comment: comment({ author: null, body: "Setup is done." }) }] } },
      ]);
      open();
      const entry = await screen.findByRole("article", { name: "Flywheel" });
      expect(within(entry).getByTestId("system-mark")).toBeInTheDocument();
      expect(within(entry).queryByText("Someone")).not.toBeInTheDocument();
    });

    it("leads with the assignment while retaining the original operating instructions", async () => {
      const createdBy = { kind: "system" as const, id: "00000000-0000-0000-0000-000000000000" };
      const description = "Internal workflow detail. ".repeat(50);
      mockFetch([...shared(), ...liveTask(taskDetail({ description, createdBy, fromSolution: { key: "ops", name: "Risk", brief: "Review supplier risk." } }))]);
      open();
      expect(await screen.findByText("Review supplier risk.")).toBeVisible();
      expect(screen.queryByText(/Internal workflow detail/)).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Agent instructions" }));
      expect(screen.getByText(/Internal workflow detail/)).toBeVisible();
    });

    /** B16: the person never wrote a BEGINS task. The catalog entry did, and the opener says so. */
    it("opens a task the system wrote with the entry it came from, and not the person's name", async () => {
      const system = { kind: "system" as const, id: "00000000-0000-0000-0000-000000000000" };
      mockFetch([...shared(), ...liveTask(taskDetail({ description: "Make the first cards.", createdBy: system, fromSolution: { key: "watch-competitors", name: "Watch competitors" } }))]);
      open();
      const description = await screen.findByRole("article", { name: "Description" });
      expect(await within(description).findByText("From the Watch competitors entry")).toBeInTheDocument();
      expect(within(description).getByTestId("system-mark")).toBeInTheDocument();
      expect(within(description).queryByText("Local Operator")).not.toBeInTheDocument();
    });

    /**
     * A live task reached 93 thread items and the page opened at the top, nineteen minutes behind the
     * newest comment. End did nothing: the scrolling element is `main`, not the window.
     */
    it("opens on the newest entry, and stops following once the reader scrolls", async () => {
      const spy = jest.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
      try {
        const agentComment = comment({ author: { kind: "agent", id: ids.writer } });
        mockFetch([
          ...shared().filter((r) => !String(r.path).endsWith("/thread")),
          ...liveTask(),
          { path: `${base}/tasks/${ids.task1}/thread`, body: { items: [{ type: "comment", comment: agentComment }] } },
        ]);
        open();
        const end = await screen.findByTestId("thread-end");
        await waitFor(() => expect(spy).toHaveBeenCalled());
        expect(spy.mock.instances).toContain(end);
      } finally {
        spy.mockRestore();
      }
    });

    it("gives the operator no edit on an agent's turn", async () => {
      const agentComment = comment({ author: { kind: "agent", id: ids.writer } });
      mockFetch([
        ...shared().filter((r) => !String(r.path).endsWith("/thread")),
        ...liveTask(),
        { path: `${base}/tasks/${ids.task1}/thread`, body: { items: [{ type: "comment", comment: agentComment }] } },
      ]);
      open();
      const turn = await screen.findByRole("article", { name: "Wren Ito" });
      expect(within(turn).queryByRole("button", { name: "Edit comment" })).toBeNull();
    });

    it("folds a finished run to one line that opens into the full block", async () => {
      const user = userEvent.setup();
      mockFetch([
        ...shared().filter((r) => !String(r.path).endsWith("/runs")),
        ...liveTask(),
        { path: `${base}/tasks/${ids.task1}/runs`, body: { items: [run()], nextCursor: null } },
        { path: new RegExp(`${base}/runs/${ids.run1}/events`), body: { items: [], nextAfter: null } },
      ]);
      open();
      const line = await screen.findByRole("button", { name: /Worked/ });
      expect(line).toHaveAttribute("aria-expanded", "false");
      expect(line).toHaveTextContent("20s");
      expect(screen.queryByRole("article", { name: "Finished" })).toBeNull();
      await user.click(line);
      expect(await screen.findByRole("article", { name: "Finished" })).toBeInTheDocument();
    });

    /** V2, V3: a run opens into how the work was done. A closed run loads nothing, so a long thread stays fast. */
    it("loads a finished run's events only when the person opens it, and then shows its transcript", async () => {
      const user = userEvent.setup();
      const calls = mockFetch([
        ...shared().filter((r) => !String(r.path).endsWith("/runs")),
        ...liveTask(),
        { path: `${base}/tasks/${ids.task1}/runs`, body: { items: [run()], nextCursor: null } },
        { path: new RegExp(`${base}/runs/${ids.run1}/events`), body: { items: [runEvent({ data: { text: "I read the brief first." } }), runEvent({ seq: 2, kind: "tool_use", data: { tool: "flywheel_get_task_context", input: {} } })], nextAfter: null } },
      ]);
      open();
      const line = await screen.findByRole("button", { name: /Worked/ });
      expect(calls.some((c) => c.url.includes(`/runs/${ids.run1}/events`))).toBe(false);
      await user.click(line);
      const block = await screen.findByRole("article", { name: "Finished" });
      expect(await within(block).findByText("I read the brief first.")).toBeInTheDocument();
      expect(within(block).getByText("Read the task's context")).toBeInTheDocument();
      expect(calls.some((c) => c.url.includes(`/runs/${ids.run1}/events`))).toBe(true);
      expect(within(block).getByRole("link", { name: "Open the full run" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${ids.run1}`);
    });

    /**
     * Run six: the Writer revised BATTLE-10 from a run on BATTLE-7, and a timer run touched it too. The card's
     * page showed neither, so the person could not see who changed the card or how.
     */
    describe("runs from other tasks", () => {
      const fromBattle7 = { ...run({ id: ids.run2, taskId: ids.task2, createdAt: "2026-10-18T11:20:00.000Z" }), task: { id: ids.task2, identifier: "ACME-2", title: "Record voiceover", fromRoutine: false }, changes: [{ kind: "updated" as const, at: "2026-10-18T11:30:00.000Z" }, { kind: "document_revised" as const, at: "2026-10-18T11:31:00.000Z" }, { kind: "updated" as const, at: "2026-10-18T11:32:00.000Z" }] };
      const timer = { ...run({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4fe2", taskId: null, scope: "company", invocationSource: "timer", createdAt: "2026-10-18T12:25:00.000Z" }), task: null, changes: [{ kind: "commented" as const, at: "2026-10-18T12:30:00.000Z" }] };
      const routes = (extra: MockRoute[] = []) => [
        ...shared().filter((r) => !String(r.path).endsWith("/elsewhere")),
        ...liveTask(),
        { path: `${base}/tasks/${ids.task1}/runs/elsewhere`, body: { items: [timer, fromBattle7] } },
        ...extra,
      ];

      it("places each run at its first change here, as a run line with a note of where it ran and what it changed", async () => {
        mockFetch(routes());
        open();
        const list = await screen.findByRole("list", { name: "Thread" });
        const notes = await within(list).findAllByTestId("elsewhere-note");
        expect(notes.map((note) => note.textContent)).toEqual(["Wren Ito, on ACME-2: updated this task, revised a document of this task", "Wren Ito, on a schedule: commented"]);
        expect(within(notes[0]!).getByRole("link", { name: "ACME-2" })).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
        const rows = within(list).getAllByRole("listitem");
        // The thread is 10:00, 11:00 and 12:00. The run from ACME-2 changed this task at 11:30, the timer run at 12:30.
        expect(rows).toHaveLength(5);
        expect(within(row(rows, 2)).getByTestId("elsewhere-note")).toBe(notes[0]);
        expect(row(rows, 2)).toHaveTextContent("Worked");
        expect(row(rows, 2)).toHaveTextContent("20s");
        expect(within(row(rows, 4)).getByTestId("elsewhere-note")).toBe(notes[1]);
      });

      it("opens a run from another task into its transcript, with the link to the full run", async () => {
        const user = userEvent.setup();
        mockFetch(routes([{ path: new RegExp(`${base}/runs/${ids.run2}/events`), body: { items: [runEvent({ runId: ids.run2, data: { text: "I revised the card on BATTLE-10." } })], nextAfter: null } }]));
        open();
        const list = await screen.findByRole("list", { name: "Thread" });
        await within(list).findAllByTestId("elsewhere-note");
        const rows = within(list).getAllByRole("listitem");
        const line = within(row(rows, 2)).getByRole("button", { name: /Worked/ });
        expect(line).toHaveAttribute("aria-expanded", "false");
        await user.click(line);
        const block = await within(row(rows, 2)).findByRole("article", { name: "Finished" });
        expect(await within(block).findByText("I revised the card on BATTLE-10.")).toBeInTheDocument();
        expect(within(block).getByRole("region", { name: "Transcript" })).toBeInTheDocument();
        expect(within(block).getByRole("link", { name: "Open the full run" })).toHaveAttribute("href", `/c/acme/agents/${ids.writer}/runs/${ids.run2}`);
      });

      it("shows the thread when the list of runs from other tasks fails to load", async () => {
        mockFetch([...shared().filter((r) => !String(r.path).endsWith("/elsewhere")), ...liveTask(), { path: `${base}/tasks/${ids.task1}/runs/elsewhere`, status: 500, body: apiError("internal", "The server failed") }]);
        open();
        const list = await screen.findByRole("list", { name: "Thread" });
        expect(within(list).getAllByRole("listitem")).toHaveLength(3);
        expect(within(list).queryByTestId("elsewhere-note")).toBeNull();
      });
    });

    /**
     * A deliverable is read beside the work that made it. The document used to open in a sheet over the whole
     * page, so the Boss could read the thing or the thread it came out of, never both. It takes the right
     * column now, which is where the rail was, and closing it gives the rail back.
     */
    it("opens a document beside the conversation, in place of the rail, and never over it", async () => {
      const user = userEvent.setup();
      mockFetch([...shared(), ...liveTask(), { path: `${base}/documents?ownerKind=task&ownerId=${ids.task1}`, body: { items: [] } }, { path: new RegExp(`${base}/documents`), body: { items: [] } }]);
      open();
      await screen.findByRole("heading", { name: "Write the script" });
      expect(screen.queryByRole("dialog")).toBeNull();
      await user.click(screen.getByRole("button", { name: "Documents" }));

      const panel = await screen.findByTestId("task-document-panel");
      expect(screen.queryByRole("dialog")).toBeNull();
      // The conversation is still there to read the document against.
      expect(screen.getByRole("heading", { name: "Write the script" })).toBeInTheDocument();
      // The rail is what the document replaced, so the two never fight for the same column.
      expect(screen.queryByRole("complementary", { name: "Properties" })).toBeNull();

      await user.click(within(panel).getByRole("button", { name: "Close the document panel" }));
      const rail = await screen.findByRole("complementary", { name: "Properties" });
      const groups = within(rail).getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
      expect(groups).toEqual(["Work", "Relationships", "About"]);
      expect(within(rail).queryByRole("tab")).toBeNull();
    });

    it("gives the browser the window: the Boss signs in on it, and a 672px sheet squeezes the page", async () => {
      const user = userEvent.setup();
      mockFetch([...shared(), ...liveTask(), { path: `${base}/tasks/${ids.task1}/browsers`, body: { items: [] } }, { path: new RegExp(`${base}/documents`), body: { items: [] } }]);
      open();
      await screen.findByRole("heading", { name: "Write the script" });
      // Files is a list and the browser is the work itself; neither is read against the thread, so both stay sheets.
      await user.click(screen.getByRole("button", { name: "Files" }));
      expect(await screen.findByRole("dialog", { name: "Files" })).toHaveClass("sm:max-w-2xl");
      await user.keyboard("{Escape}");
      await user.click(screen.getByRole("button", { name: "Browser" }));
      const sheet = await screen.findByRole("dialog", { name: "Browser" });
      expect(sheet).toHaveClass("sm:max-w-[min(97vw,1420px)]");
      expect(sheet).not.toHaveClass("sm:max-w-2xl");
    });
  });

  /** The rail's cost row holds one standard: usage the figure does not count never reads as a zero. */
  describe("the cost row", () => {
    const costRoute = (cost: TaskCost): MockRoute => ({ path: `${base}/tasks/${ids.task1}/cost`, body: cost });
    const rail = () => screen.findByRole("complementary", { name: "Properties" });

    it("prints the money when every event was priced", async () => {
      mockFetch([...shared(), ...liveTask(), costRoute(taskCost({ costCents: 1000 }))]);
      open();
      expect(await within(await rail()).findByText("$10.00")).toBeInTheDocument();
    });

    /** $0.00 beside a task that ran looks broken. A plan the Boss already bought paid for those runs. */
    it("says the plan paid for the runs instead of reading zero", async () => {
      mockFetch([...shared(), ...liveTask(), costRoute(taskCost({ costCents: 0, runCount: 3, unpricedEventCount: 0, includedEventCount: 3 }))]);
      open();
      const pane = await rail();
      expect(await within(pane).findByText("Included in your plan")).toBeInTheDocument();
      expect(within(pane).queryByText("$0.00")).toBeNull();
    });

    it("still says nothing could price the usage, even when a plan paid for some of it", async () => {
      mockFetch([...shared(), ...liveTask(), costRoute(taskCost({ costCents: 0, unpricedEventCount: 2, includedEventCount: 1 }))]);
      open();
      expect(await within(await rail()).findByText("Not priced")).toBeInTheDocument();
    });
  });

  /** Recommendation 2: the rail says who asked for the task, and the thread opens the run that made it. */
  describe("the tasks under this one", () => {
    const child = (n: number, overrides: Partial<TaskDetail["children"][number]> = {}): TaskDetail["children"][number] => ({
      id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e${String(5000 + n).padStart(4, "0")}`,
      identifier: `ACME-${n + 10}`,
      title: `Step ${n}`,
      status: "done",
      priority: 0,
      assignee: null,
      blockedReason: null,
      waitsFor: [],
      ...overrides,
    });
    const children = (): TaskDetail["children"] => {
      const done = Array.from({ length: 25 }, (_, i) => child(i + 1));
      const waiting = child(26, { status: "todo", title: "Publish the battlecards to the sales channel", assignee: { kind: "agent", id: ids.writer } });
      const next = child(27, { status: "todo", title: "Draft the battlecards", assignee: { kind: "agent", id: ids.writer } });
      waiting.waitsFor = [next.id];
      return [...done, waiting, next, child(28, { status: "in_progress", waitsFor: [next.id] }), child(29, { status: "blocked", waitsFor: [next.id] })];
    };
    const openTab = async () => {
      const user = userEvent.setup();
      mockFetch([{ path: `${base}/agents`, body: { items: [cmo(), writer({ name: "Producer" })] } }, ...shared(), ...liveTask(taskDetail({ children: children() }))]);
      open();
      return { user, panel: await screen.findByRole("region", { name: "Tasks under this one" }) };
    };

    it("shows 25 of 29 done and a bar", async () => {
      const { panel } = await openTab();
      expect(panel).toHaveTextContent("25 of 29 done");
      expect(within(panel).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
    });

    it("names the first open child that waits for nothing as Next, with its assignee", async () => {
      const { panel } = await openTab();
      const next = within(panel).getByTestId("subtasks-next");
      expect(next).toHaveTextContent("Next");
      expect(next).toHaveTextContent("ACME-37");
      expect(next).toHaveTextContent("Draft the battlecards");
      await waitFor(() => expect(next).toHaveTextContent("Producer"));
    });

    it("shows status, full title on hover, assignee and identifier, and folds the done ones", async () => {
      const { user, panel } = await openTab();
      const openList = within(panel).getByRole("list", { name: "Open" });
      const rows = within(openList).getAllByRole("listitem");
      expect(rows).toHaveLength(4);
      const first = row(rows, 0);
      expect(within(first).getByText("Publish the battlecards to the sales channel")).toHaveAttribute("title", "Publish the battlecards to the sales channel");
      expect(within(first).getByText("ACME-36")).toBeInTheDocument();
      expect(within(first).getByLabelText("Todo")).toBeInTheDocument();
      await waitFor(() => expect(first).toHaveTextContent("Producer"));
      expect(row(rows, 2)).toHaveTextContent("Unassigned");
      expect(within(panel).queryByText("Step 1")).toBeNull();
      await user.click(within(panel).getByRole("button", { name: "Done (25)" }));
      expect(within(panel).getByText("Step 1")).toBeInTheDocument();
    });
  });

  /** Part 8, Task 8.3: the tree behind a card shows in the main view, not only in the rail's tab. */
  describe("the tree behind a task", () => {
    const parent = { id: ids.task2, identifier: "ACME-2", title: "Write the first card for each competitor", status: "done" as const, priority: 0, assignee: null, blockedReason: null };
    const child = (n: number, overrides: Partial<TaskDetail["children"][number]> = {}): TaskDetail["children"][number] => ({
      id: `019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e${String(6000 + n).padStart(4, "0")}`,
      identifier: `ACME-${n + 40}`,
      title: `Step ${n}`,
      status: "todo",
      priority: 0,
      assignee: null,
      blockedReason: null,
      waitsFor: [],
      ...overrides,
    });

    it("names the parent above the conversation, as a link to it", async () => {
      mockFetch([...shared(), ...liveTask(taskDetail({ parent }))]);
      open();
      const tree = await screen.findByTestId("task-tree-line");
      const link = within(tree).getByRole("link", { name: /ACME-2/ });
      expect(link).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
      expect(tree).toHaveTextContent(/^Under\s*ACME-2/);
      expect(tree).toHaveTextContent("Write the first card for each competitor");
    });

    it("lists the child tasks in the main view with their status and assignee", async () => {
      const children = [child(1, { title: "Correct the pricing copy", status: "in_progress", assignee: { kind: "agent", id: ids.writer } }), child(2, { title: "Read the pricing page", status: "done" })];
      mockFetch([{ path: `${base}/agents`, body: { items: [cmo(), writer({ name: "Writer" })] } }, ...shared(), ...liveTask(taskDetail({ children }))]);
      open();
      const section = await screen.findByRole("region", { name: "Tasks under this one" });
      expect(section).toHaveTextContent("1 of 2 done");
      const rows = within(within(section).getByRole("list", { name: "Open" })).getAllByRole("listitem");
      expect(rows).toHaveLength(1);
      expect(within(row(rows, 0)).getByText("Correct the pricing copy")).toBeInTheDocument();
      expect(within(row(rows, 0)).getByLabelText("In progress")).toBeInTheDocument();
      expect(within(row(rows, 0)).getByText("ACME-41")).toBeInTheDocument();
      await waitFor(() => expect(row(rows, 0)).toHaveTextContent("Writer"));
    });

    it("shows no tree line and no child list for a task with neither", async () => {
      mockFetch([...shared(), ...liveTask()]);
      open();
      await screen.findByRole("heading", { name: "Write the script" });
      expect(screen.queryByTestId("task-tree-line")).toBeNull();
      expect(screen.queryByRole("region", { name: "Tasks under this one" })).toBeNull();
    });
  });

  /** Spec 2026-11-03, section 4: a task with a work product names it, its stage, and what done does to it. */
  describe("Part of", () => {
    const partOf = { id: workProductIds.first, title: "Ford Model T in 60 seconds", typeLabel: "Short video", stageId: stageIds.working, stageName: "Working" };
    /** The work product has two tasks: one done, and this one, open in Working. */
    const detail = (overrides: Parameters<typeof workProductDetail>[0] = {}) =>
      workProductDetail({ tasks: { done: 1, total: 2, open: 1, items: [workTask(), workTask({ id: ids.task1, identifier: "ACME-1", status: "in_progress", stageId: stageIds.working, completedAt: null })] }, ...overrides });
    const withWorkProduct = (body = detail()) => [{ path: `${base}/work-products/${workProductIds.first}`, body }, ...shared(), ...liveTask(taskDetail({ workProduct: partOf, workProductId: workProductIds.first, workProductStageId: stageIds.working, parent: { id: ids.task2, identifier: "ACME-2", title: "Make the video", status: "done", priority: 0, assignee: null, blockedReason: null } }))];

    it("asks to stop the work product when a cancel leaves it with no open task, and a stop sends the reason", async () => {
      const user = userEvent.setup();
      const none = detail({ tasks: { done: 1, total: 2, open: 0, items: [workTask(), workTask({ id: ids.task1, identifier: "ACME-1", status: "cancelled", stageId: stageIds.working, completedAt: null })] } });
      const calls = mockFetch([{ method: "POST", path: `${base}/work-products/${workProductIds.first}/stop`, body: { ...none, closedAt: at, stopReason: "No page is needed." } }, ...withWorkProduct(none)]);
      open();
      await screen.findByRole("heading", { name: "Write the script" });
      await user.click(screen.getByRole("combobox", { name: "Status" }));
      await user.click(await screen.findByRole("option", { name: "Cancelled" }));
      const dialog = await screen.findByRole("dialog", { name: "Stop Ford Model T in 60 seconds" });
      expect(dialog).toHaveTextContent("You cancelled the last open task of this work product.");
      await user.type(within(dialog).getByLabelText("Why the work stops"), "No page is needed.");
      await user.click(within(dialog).getByRole("button", { name: "Stop the work" }));
      await waitFor(() => expect(calls.find((c) => c.method === "POST" && c.url.endsWith("/stop"))?.body).toEqual({ reason: "No page is needed." }));
    });

    it("does not ask to stop the work product when another task of it is open", async () => {
      const user = userEvent.setup();
      mockFetch(withWorkProduct());
      open();
      await screen.findByRole("heading", { name: "Write the script" });
      await user.click(screen.getByRole("combobox", { name: "Status" }));
      await user.click(await screen.findByRole("option", { name: "Cancelled" }));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Task updated"));
      expect(screen.queryByRole("dialog", { name: /^Stop / })).toBeNull();
    });

    it("names the work product, its stage, its tasks done and what done does, in place of the parent line", async () => {
      mockFetch(withWorkProduct());
      open();
      const card = await screen.findByTestId("task-part-of");
      expect(card).toHaveAttribute("href", `/c/acme/work/${workProductIds.first}`);
      expect(within(card).getByTestId("type-chip")).toHaveTextContent("Short video");
      expect(card).toHaveTextContent("Ford Model T in 60 seconds");
      await waitFor(() => expect(within(card).getByTestId("task-part-of-line")).toHaveTextContent("In Working · 1 of 2 tasks done · when this task is done, it goes out"));
      expect(screen.queryByTestId("task-tree-line")).toBeNull();
    });

    it("says done waits for the other open tasks of the work product", async () => {
      const items = [...detail().tasks.items, workTask({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b09", identifier: "MEDA-409", status: "todo", completedAt: null })];
      mockFetch(withWorkProduct(detail({ tasks: { done: 1, total: 3, open: 2, items } })));
      open();
      const card = await screen.findByTestId("task-part-of");
      await waitFor(() => expect(card).toHaveTextContent("it moves when 1 other open task is done too"));
    });

    it("lists the work product, the stage the task serves and where done moves it in the properties", async () => {
      mockFetch(withWorkProduct(detail({ stage: { id: stageIds.triage, key: "triage", name: "Triage", position: 0, isTerminal: false } })));
      open();
      expect(await screen.findByRole("link", { name: "Ford Model T in 60 seconds" })).toHaveAttribute("href", `/c/acme/work/${workProductIds.first}`);
      await waitFor(() => expect(screen.getByTestId("task-stage-served")).toHaveTextContent("Working"));
      expect(screen.getByTestId("task-done-moves")).toHaveTextContent("Working");
    });
  });

  describe("where the task came from", () => {
    const rail = () => screen.findByRole("complementary", { name: "Properties" });
    const producer = (): MockRoute => ({ path: `${base}/agents`, body: { items: [cmo(), writer({ name: "Producer" })] } });
    const origin = async () => within(await rail()).findByTestId("task-origin");
    const viaProducer = [{ kind: "agent" as const, id: ids.writer }];

    it("reads You via Producer for a task the agent made from the viewer's task", async () => {
      mockFetch([producer(), ...shared(), ...liveTask(taskDetail({ origin: { kind: "person", by: { kind: "user", id: ids.operator }, via: viaProducer, run: ids.run1 } }))]);
      open();
      await waitFor(async () => expect(await origin()).toHaveTextContent("You via Producer"));
    });

    it("names another person who asked", async () => {
      const other = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f02";
      mockFetch([
        producer(),
        { path: `${base}/user-directory`, body: { items: [{ userId: other, slug: "maria", displayName: "Maria Lopez", avatarSeed: other, title: "", role: "member" }] } },
        ...shared(),
        ...liveTask(taskDetail({ origin: { kind: "person", by: { kind: "user", id: other }, via: viaProducer, run: ids.run1 } })),
      ]);
      open();
      await waitFor(async () => expect(await origin()).toHaveTextContent("Maria Lopez via Producer"));
    });

    it("names the routine, and links to it", async () => {
      const routineId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f80";
      mockFetch([producer(), ...shared(), ...liveTask(taskDetail({ origin: { kind: "routine", routine: { id: routineId, name: "Daily start" }, run: ids.run2, via: [] } }))]);
      open();
      const line = await origin();
      expect(line).toHaveTextContent("Daily start routine");
      expect(within(line).getByRole("link", { name: "Daily start routine" })).toHaveAttribute("href", `/c/acme/routines/${routineId}`);
    });

    /** Part 4: work an agent started on its own names the number it moves. */
    it("names the number the task moves", async () => {
      mockFetch([producer(), ...shared(), ...liveTask(taskDetail({ moves: { measureId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f81", key: "video-views", name: "Video views" } }))]);
      open();
      const moves = await within(await rail()).findByTestId("task-moves");
      expect(moves).toHaveTextContent("Video views");
      expect(within(await rail()).getByText("Moves")).toBeInTheDocument();
    });

    it("shows no Moves line for a task that names no number", async () => {
      mockFetch([producer(), ...shared(), ...liveTask()]);
      open();
      await within(await rail()).findByTestId("task-origin");
      expect(within(await rail()).queryByTestId("task-moves")).toBeNull();
    });

    it("names the catalog entry", async () => {
      mockFetch([producer(), ...shared(), ...liveTask(taskDetail({ origin: { kind: "entry", solution: { key: "watch-competitors", name: "Watch competitors" }, via: [] } }))]);
      open();
      expect(await origin()).toHaveTextContent("From the Watch competitors entry");
    });

    it("opens the transcript of the run that made the task under How on the created line", async () => {
      const user = userEvent.setup();
      const created = activity({ actor: { kind: "agent", id: ids.writer }, kind: "created", data: { identifier: "ACME-1" } });
      mockFetch([
        producer(),
        { path: `${base}/tasks/${ids.task1}/thread`, body: { items: [{ type: "activity", activity: created }] } },
        { path: `${base}/runs/${ids.run1}`, body: run({ taskId: ids.task2 }) },
        { path: new RegExp(`${base}/runs/${ids.run1}/events`), body: { items: [runEvent({ data: { text: "I will split the week into days." } })], nextAfter: null } },
        ...shared(),
        ...liveTask(taskDetail({ createdByRunId: ids.run1, origin: { kind: "person", by: { kind: "user", id: ids.operator }, via: viaProducer, run: ids.run1 } })),
      ]);
      open();
      const list = await screen.findByRole("list", { name: "Thread" });
      expect(await within(list).findByText("Producer")).toBeInTheDocument();
      expect(list).toHaveTextContent("created this task");
      const how = within(list).getByRole("button", { name: "How" });
      expect(screen.queryByRole("region", { name: "Transcript" })).toBeNull();
      await user.click(how);
      expect(await screen.findByText("I will split the week into days.")).toBeInTheDocument();
    });

    it("has no How on the created line of a task a person filed", async () => {
      mockFetch([producer(), { path: `${base}/tasks/${ids.task1}/thread`, body: { items: [{ type: "activity", activity: activity({ kind: "created", data: { identifier: "ACME-1" } }) }] } }, ...shared(), ...liveTask()]);
      open();
      const list = await screen.findByRole("list", { name: "Thread" });
      expect(await within(list).findByText("created this task")).toBeInTheDocument();
      expect(within(list).queryByRole("button", { name: "How" })).toBeNull();
    });
  });
});
