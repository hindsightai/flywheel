import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { useRouter } from "@/i18n/navigation";
import type { Task, TaskInteraction } from "@hindsight-os/shared";
import { activity, api, artifact, comment, company, documentDetail, ids, me, revision, revisionSummary, taskDetail } from "@/test/fixtures";
import { formatDateTime } from "@/lib/format";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { approvalId, assetId, businessFunction, deliverable, deliverableTaskId, sendOutRequest, teamRoutes, waitingGroup, waitingQuestion, withTrait } from "@/components/teams/test-fixtures";
import { workProductDetail, workProductIds } from "@/components/work-products/test-fixtures";
import { ReviewDeliverablePage } from "./review-deliverable-page";

/** The Ford video, held at its rule: in review, with the `approve` request that sends it out pending. */
const held = (overrides: Partial<Task> = {}) => taskDetail({ ...deliverable({ status: "in_review", completedAt: null, assignee: { kind: "agent", id: ids.cmo }, workProductId: workProductIds.first, ...overrides }) });

/** The requests on the task: the hold on the Ford video, unless a test says otherwise. */
const requestsOf = (status: "pending" | "change_requested" = "pending"): TaskInteraction[] => [
  sendOutRequest(status === "change_requested" ? { status, changesRequested: 1, resolvedBy: { kind: "user", id: ids.operator }, resolvedAt: "2026-10-30T18:00:00.000Z", result: { note: "Cut beat 6." } } : {}),
];

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}, task = held(), requests = requestsOf()) => [
  { path: api("/me"), body: me() },
  { path: api(`/companies/${ids.company}/tasks/by-identifier/MEDA-387`), body: task },
  { path: api(`/companies/${ids.company}/tasks/${deliverableTaskId}`), body: task },
  { path: api(`/companies/${ids.company}/tasks/${deliverableTaskId}/thread`), body: { items: [{ type: "comment", comment: comment({ taskId: deliverableTaskId, body: "The closing line names 1913 on screen." }) }] } },
  { path: api(`/companies/${ids.company}/tasks/${deliverableTaskId}/interactions`), body: { items: requests } },
  { path: api(`/companies/${ids.company}/user-directory`), body: { items: [{ userId: ids.operator, slug: "local-operator", displayName: "Local Operator", avatarSeed: ids.operator, title: "", role: "owner" }] } },
  { method: "POST" as const, path: api(`/companies/${ids.company}/interactions/${approvalId}/accept`), body: sendOutRequest({ status: "accepted" }) },
  { method: "POST" as const, path: api(`/companies/${ids.company}/interactions/${approvalId}/request-change`), body: sendOutRequest({ status: "change_requested", changesRequested: 1 }) },
  // The work product carries the type, so the page names the type and its approve word from it.
  ...teamRoutes({ groups: [], workProductDetails: [workProductDetail()], ...extra }),
];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}, key = "MEDA-387") => {
  const calls = mockFetch(routes(extra));
  renderWithProviders(<ReviewDeliverablePage taskId={key} />, { company: company() });
  return calls;
};

describe("ReviewDeliverablePage on a preview", () => {
  const pull = { workProductId: workProductIds.first, branch: "hos/wp-abc", state: "draft", number: 7, url: "https://github.com/acme/site/pull/7", lastPushedSha: "first", headSha: "first", approvedSha: null, previewState: "ready", previewUrl: "https://site-abc.example.test", previewPath: "/pages/new", previewFailed: false, note: null, checks: [], statuses: [] };
  const onPreview = (view: object) => {
    const request = sendOutRequest({ payload: { title: "Approve the page on its preview", effect: { kind: "send_out", taskId: deliverableTaskId }, previewCommit: "first", previewWorkProductId: workProductIds.first } });
    mockFetch([{ path: api(`/companies/${ids.company}/work-products/${workProductIds.first}/pull-request`), body: view }, ...routes({}, held(), [request])]);
    renderWithProviders(<ReviewDeliverablePage taskId="MEDA-387" />, { company: company() });
  };

  it("leads with Open the finished page, and the button only approves, because the merge does the act", async () => {
    onPreview(pull);
    const link = await screen.findByRole("link", { name: /Open the finished page/ });
    expect(link).toHaveAttribute("href", "https://site-abc.example.test/pages/new");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("stops the approval while the preview builds, and says why", async () => {
    onPreview({ ...pull, previewState: "building", previewUrl: null });
    expect(await screen.findByRole("status")).toHaveTextContent("It is still building");
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
  });
});

describe("ReviewDeliverablePage", () => {
  it("makes the deliverable the object on the screen: the video plays and can seek", async () => {
    render();
    const player = await screen.findByTestId("deliverable-video");
    expect(player).toHaveAttribute("src", `/api/v1/assets/${assetId}/content`);
    // The server answers a Range request, so the player asks for the metadata and seeks from there.
    expect(player).toHaveAttribute("preload", "metadata");
  });

  it("opens the task by its id as well as by its identifier", async () => {
    const calls = render({}, deliverableTaskId);
    expect(await screen.findByTestId("deliverable-video")).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith(`/tasks/${deliverableTaskId}`))).toBe(true);
    expect(calls.some((call) => call.url.includes("/by-identifier/"))).toBe(false);
  });

  it("shows the task's own text when the deliverable is text and has no file", async () => {
    mockFetch(routes({ artifacts: [] }, held({ description: "# Mem0 battlecard\n\nMem0 calls itself drop-in memory. Read on 2026-10-30." })));
    renderWithProviders(<ReviewDeliverablePage taskId="MEDA-387" />, { company: company() });
    const text = await screen.findByTestId("deliverable-text");
    expect(within(text).getByText(/drop-in memory/)).toBeInTheDocument();
    expect(screen.queryByText(/has no file to play/)).toBeNull();
  });

  it("says what it is, what changed, which slot it takes and the numbers it moves", async () => {
    render();
    expect(await screen.findByText("Short video, made by the Generated Genius AI function.")).toBeInTheDocument();
    expect(screen.getByText("Nobody has signed it off yet.")).toBeInTheDocument();
    expect(await screen.findByText("Local Operator wrote: The closing line names 1913 on screen.")).toBeInTheDocument();
    expect(screen.getByText("2 slots a day: 08:00, 18:00")).toBeInTheDocument();
    expect(await screen.findByText("Video views, Average percent watched, Engaged views")).toBeInTheDocument();
  });

  it("keeps the link to the task at the bottom, small", async () => {
    render();
    expect(await screen.findByRole("link", { name: "MEDA-387" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-387");
  });

  it("approves the request that holds the task, and the button names the act that completes the type", async () => {
    const calls = render();
    const user = userEvent.setup();
    const button = await screen.findByRole("button", { name: "Approve and publish" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/interactions/${approvalId}/accept`))).toBe(true));
  });

  it("asks for a change, and sends the note with it", async () => {
    const calls = render();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Ask for a change" }));
    await user.type(screen.getByRole("textbox", { name: "What to change" }), "Cut beat 6.");
    const send = screen.getByRole("button", { name: "Send it back" });
    await waitFor(() => expect(send).toBeEnabled());
    await user.click(send);
    await waitFor(() => expect(calls.some((call) => call.url.endsWith(`/interactions/${approvalId}/request-change`))).toBe(true));
    const sent = calls.find((call) => call.url.endsWith("/request-change"));
    expect(sent?.body).toEqual({ note: "Cut beat 6." });
  });

  it("offers no decision on a task no request holds", async () => {
    mockFetch(routes({}, held(), []));
    renderWithProviders(<ReviewDeliverablePage taskId="MEDA-387" />, { company: company() });
    expect(await screen.findByText("Nothing waits on you for this one.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and publish" })).toBeNull();
  });

  /**
   * Decision 2: a function that reviews no output has no review screen, unless a request waits on the page.
   *
   * The task and its file are the same as in every test above. Only the trait changes, and the screen sends
   * the person to the task rather than drawing a player and two buttons.
   */
  it("has no review screen for a function that reviews no output, when no request waits", async () => {
    mockFetch(routes({ functions: [withTrait(businessFunction(), "reviewableOutput", false)] }, held(), []));
    renderWithProviders(<ReviewDeliverablePage taskId="MEDA-387" />, { company: company() });
    expect(await screen.findByText("Nothing here is reviewed")).toBeInTheDocument();
    expect(screen.queryByTestId("deliverable-video")).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Open the task" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-387");
  });

  /** A link to a request never lands on a page with no decision. */
  it("shows the decision of a waiting request, whatever the function's traits say", async () => {
    render({ functions: [withTrait(businessFunction(), "reviewableOutput", false)] });
    expect(await screen.findByRole("button", { name: /Approve/ })).toBeInTheDocument();
    expect(screen.queryByText("Nothing here is reviewed")).toBeNull();
  });

  it("leads with the request's title, and keeps the decision in a bar at the foot of the window", async () => {
    render();
    expect(await screen.findByRole("heading", { level: 2, name: "Send out the Ford video" })).toBeInTheDocument();
    const bar = await screen.findByTestId("decision-bar");
    expect(bar).toHaveClass("sticky", "bottom-0");
    expect(within(bar).getByRole("button", { name: "Ask for a change" })).toBeInTheDocument();
  });

  it("decides the request the link names", async () => {
    const other = sendOutRequest({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f49", title: "Approve the second thing", payload: { title: "Approve the second thing", detail: "Words." } });
    mockFetch(routes({}, held(), [...requestsOf(), other]));
    renderWithProviders(<ReviewDeliverablePage taskId="MEDA-387" requestId={other.id} />, { company: company() });
    expect(await screen.findByRole("heading", { level: 2, name: "Approve the second thing" })).toBeInTheDocument();
  });

  it("confirms the decision and goes to the next request", async () => {
    const next = waitingQuestion({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f49", kind: "approve", reads: "deliverable", taskIdentifier: "MEDA-389" });
    const decided = waitingQuestion({ id: approvalId, kind: "approve", reads: "deliverable", taskIdentifier: "MEDA-387" });
    render({ groups: [waitingGroup({ questions: [decided, next] })] });
    const user = userEvent.setup();
    const button = await screen.findByRole("button", { name: "Approve and publish" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("You approved: Send out the Ford video"));
    expect(useRouter().push).toHaveBeenCalledWith(`/c/acme/review/MEDA-389?request=${next.id}`);
  });

  it("goes to the team when nothing else waits", async () => {
    render({ groups: [waitingGroup({ questions: [waitingQuestion({ id: approvalId, kind: "approve", reads: "deliverable", taskIdentifier: "MEDA-387" })] })] });
    const user = userEvent.setup();
    const button = await screen.findByRole("button", { name: "Approve and publish" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect(useRouter().push).toHaveBeenCalledWith("/c/acme/teams/video-production"));
  });

  /** The decision moves the person on. The second click of a double click must not approve the next request. */
  it("ignores the second click of a double click", async () => {
    const calls = render();
    const button = await screen.findByRole("button", { name: "Approve and publish" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button, { detail: 2 });
    expect(calls.some((call) => call.url.endsWith("/accept"))).toBe(false);
  });

  /** After "Ask for a change" the next move is the team's. The screen says so and offers no decision. */
  it("offers no approval while the request is sent back, and says the team has it", async () => {
    mockFetch(routes({}, held(), requestsOf("change_requested")));
    renderWithProviders(<ReviewDeliverablePage taskId="MEDA-387" />, { company: company() });
    expect(await screen.findByText(/^You asked for a change on .*\. The team has it\.$/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and publish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask for a change" })).toBeNull();
    expect(within(screen.getByTestId("approval-chain")).getByText("Being changed on your note")).toBeInTheDocument();
  });

  /** Task 3.17: the chain reads the request's state. */
  it("shows the request that holds the task as its chain", async () => {
    render();
    const chain = await screen.findByTestId("approval-chain");
    expect(within(chain).getByText("Sent for approval")).toBeInTheDocument();
    expect(within(chain).getByText("You approve")).toBeInTheDocument();
  });

  /** A request a person approved earlier on the task names who signed it off. */
  it("names the request already approved on the task under who signed it off", async () => {
    const reviewed = sendOutRequest({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f49", title: "Review Ford's $5 day", status: "accepted", payload: { title: "Review Ford's $5 day", effect: { kind: "complete_task", taskId: deliverableTaskId } }, resolvedBy: { kind: "user", id: ids.operator }, resolvedAt: "2026-10-29T09:00:00.000Z" });
    mockFetch(routes({}, held(), [reviewed, ...requestsOf()]));
    renderWithProviders(<ReviewDeliverablePage taskId="MEDA-387" />, { company: company() });
    expect(await screen.findByText(`Local Operator approved it on ${formatDateTime("2026-10-29T09:00:00.000Z")}.`)).toBeInTheDocument();
    expect(screen.queryByText("Nobody has signed it off yet.")).toBeNull();
  });

  /** Friction item 6: the request title named no one. The line names the person and the time. */
  it("names the person who signed it off and the time, and not the request's title", async () => {
    const sent = sendOutRequest({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f49", title: "Send out the hindsight battlecard: MEDA-387", status: "accepted", resolvedBy: { kind: "user", id: ids.operator }, resolvedAt: "2026-11-02T03:02:34.594Z" });
    mockFetch(routes({}, held(), [sent]));
    renderWithProviders(<ReviewDeliverablePage taskId="MEDA-387" />, { company: company() });
    expect(await screen.findByText(`Local Operator approved it on ${formatDateTime("2026-11-02T03:02:34.594Z")}.`)).toBeInTheDocument();
    expect(screen.queryByText("Send out the hindsight battlecard: MEDA-387")).toBeNull();
  });

  /** Friction item 6: the card the person came to read was a cut-off preview. The page shows the whole document. */
  it("shows the whole document of a written deliverable as rendered Markdown", async () => {
    const card = artifact({ kind: "document", title: "Hindsight against Letta: battlecard", body: null, preview: "# Hindsight against Letta\n\n**Scope:** Hindsight", documentId: ids.document, taskId: deliverableTaskId });
    const doc = documentDetail({ currentRevision: revision({ body: "# Hindsight against Letta\n\n**Scope:** Hindsight's public memory services.\n\n## Positioning\n\nThe last line of the card." }) });
    mockFetch([{ path: api(`/companies/${ids.company}/documents/${ids.document}`), body: doc }, { path: api(`/companies/${ids.company}/documents/${ids.document}/revisions`), body: { items: [revisionSummary()] } }, ...routes({ artifacts: [card] })]);
    renderWithProviders(<ReviewDeliverablePage taskId="MEDA-387" />, { company: company() });
    const text = await screen.findByTestId("deliverable-text");
    // Jest renders react-markdown as its source, so the test reads the whole body. The browser check reads the rendering.
    expect(await within(text).findByText(/## Positioning\s+The last line of the card\./)).toBeInTheDocument();
  });

  /** Friction item 6: the agents' comments carried task IDs and links for other agents. The person reads versions, send-backs and their own notes. */
  it("shows versions, send-backs and the person's notes under what changed, and no agent comment", async () => {
    const card = artifact({ kind: "document", body: null, preview: "# Card", documentId: ids.document, taskId: deliverableTaskId });
    const items = [
      { type: "comment", comment: comment({ taskId: deliverableTaskId, author: { kind: "agent", id: ids.cmo }, body: "I reviewed PLANFR-16 at http://localhost:4800/c/acme/tasks/PLANFR-16.", createdAt: "2026-10-30T10:00:00.000Z" }) },
      { type: "activity", activity: activity({ taskId: deliverableTaskId, kind: "approval_decided", data: { interactionId: approvalId, status: "change_requested", note: "Cut beat 6." }, createdAt: "2026-10-30T11:00:00.000Z" }) },
      { type: "comment", comment: comment({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f4a", taskId: deliverableTaskId, body: "Keep the hook.", createdAt: "2026-10-30T12:00:00.000Z" }) },
    ];
    mockFetch([
      { path: api(`/companies/${ids.company}/tasks/${deliverableTaskId}/thread`), body: { items } },
      { path: api(`/companies/${ids.company}/documents/${ids.document}`), body: documentDetail() },
      { path: api(`/companies/${ids.company}/documents/${ids.document}/revisions`), body: { items: [revisionSummary({ id: ids.revision2, revisionNumber: 2, author: { kind: "agent", id: ids.cmo }, summary: "Moved D2's notes.", createdAt: "2026-10-30T13:00:00.000Z" }), revisionSummary({ createdAt: "2026-10-30T09:00:00.000Z" })] } },
      ...routes({ artifacts: [card] }),
    ]);
    renderWithProviders(<ReviewDeliverablePage taskId="MEDA-387" />, { company: company() });
    expect(await screen.findByText("Version 2")).toBeInTheDocument();
    expect(screen.getByText("Version 1")).toBeInTheDocument();
    expect(await screen.findByText("Local Operator sent it back: Cut beat 6.")).toBeInTheDocument();
    expect(screen.getByText("Local Operator wrote: Keep the hook.")).toBeInTheDocument();
    expect(screen.queryByText(/localhost:4800/)).toBeNull();
    expect(screen.queryByText(/Moved D2/)).toBeNull();
  });

  /** Friction item 6: "It promises nothing yet." and "The function reports no number yet." say nothing to the person. */
  it("leaves out the slot and number lines when the function promises nothing and reports no number", async () => {
    render({ functions: [businessFunction({ commitment: null })], solution: { reports: [] } });
    expect(await screen.findByText("Short video, made by the Generated Genius AI function.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Which slot it takes")).toBeNull());
    expect(screen.queryByText("The numbers it moves")).toBeNull();
    expect(screen.queryByText(/promises nothing/)).toBeNull();
    expect(screen.queryByText("The function reports no number yet.")).toBeNull();
  });
});
