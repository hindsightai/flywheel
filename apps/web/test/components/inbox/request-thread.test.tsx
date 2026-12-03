import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RequestThreadDetail, RequestThreadMessage } from "@hindsight-os/shared";
import { accessRequest, company, ids, interaction, me, taskDetail } from "@test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { useRouter } from "@/i18n/navigation";
import { rememberLastTeam } from "@/lib/last-team";
import { team } from "@/components/teams/test-fixtures";
import { Sidebar } from "@/components/shell/sidebar";
import { ShellProvider } from "@/components/shell/shell-context";
import { MailboxPage } from "@/components/inbox/mailbox-page";

jest.mock("react-markdown", () => jest.requireActual("react-markdown/actual"));
jest.mock("remark-gfm", () => jest.requireActual("remark-gfm/actual"));

const uid = (n: number) => `b1000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const root = `/api/v1/companies/${ids.company}/mailbox`;
const path = (id: string) => `${root}/conversations/${id}`;
const sender = { kind: "agent", id: ids.writer, role: "Publisher", team: "Video team" } as const;
const createdAt = "2026-12-03T14:00:00.000Z";
const previewUrl = "https://fall-preview.vercel.app/guides/fall-planting";
function cut(n: number, current: boolean): RequestThreadMessage {
  return {
    id: uid(n + 20), body: `The **${current ? "revised" : "first"}** trailer is ready.`, sender, createdAt,
    attachments: [{ id: uid(n + 40), assetId: uid(n + 50), contentUrl: "/must-use-scoped-path", contentType: "video/mp4", filename: `Trailer cut ${n}` }],
    review: {
      workProductId: uid(3), revisionId: uid(n + 70), revisionNumber: n, assetId: uid(n + 50),
      mediaArtifactId: uid(n + 60), effectKind: "send_out", previewUrl: current ? previewUrl : null,
      markdown: current ? "A **versioned draft** for readers." : null,
    },
    attempt: { id: uid(n + 30), status: current ? "open" : "superseded", outcome: current ? null : "replaced" },
  };
}
function review(): RequestThreadDetail {
  return {
    kind: "request", id: uid(1), subject: "Review the Gopher trailer", ownerAgentId: sender.id,
    ownerRole: sender.role, sourceTaskId: ids.task1, teamSlug: "video", sender,
    preview: "The **shorter cut** is ready.", updatedAt: createdAt, unread: true, needsAction: true, hasOpenAttempt: true,
    messages: [cut(1, false), cut(2, true)], currentAttemptId: uid(32),
    actions: [{ key: "approve", label: "Approve for publishing", capability: "decisions:answer" }],
  };
}
const settings = {
  ...review(), id: uid(2), subject: "Choose the title", preview: "Here are two titles.", updatedAt: "2026-12-03T15:00:00.000Z",
  actions: [], messages: [],
};
function routes(getThread: () => RequestThreadDetail, extra: MockRoute[] = []) {
  return [
    ...extra,
    { path: `/api/v1/companies/${ids.company}/teams`, body: { items: [team({ slug: "video", name: "Video team" })] } },
    { path: root, body: { rows: [], needsActionCount: 0 } },
    { path: root + "/conversations", body: () => ({ items: [settings, getThread()], aliases: { [`question:${uid(32)}`]: uid(1) } }) },
    { path: root + "/feedback", body: { items: [] } },
    { path: root + "/history", body: { items: [] } },
    { path: `/api/v1/companies/${ids.company}/access-requests`, body: { items: [], browserConnectionId: null } },
    { path: "/api/v1/me", body: me() },
    { path: `/api/v1/companies/${ids.company}/tasks/${ids.task1}`, body: taskDetail() },
    { path: path(uid(1)), body: getThread },
    { path: path(uid(1)) + "/read", method: "PUT", status: 204 },
  ] satisfies MockRoute[];
}
beforeEach(() => {
  globalThis.__hosTestSearch = "";
  sessionStorage.clear();
  localStorage.clear();
});
afterEach(() => { globalThis.__hosTestSearch = ""; });

it("updates the navigation badge and inbox together when a pending request is read", async () => {
  let thread = review();
  mockFetch(routes(() => thread, [
    { path: root + "/conversations", body: () => ({ items: [thread, { ...settings, teamSlug: "support" }] }) },
    { path: path(thread.id) + "/read", method: "PUT", status: 204, body: () => { thread = { ...thread, unread: false }; } },
  ]));
  globalThis.__hosTestPathname = "/c/acme/inbox";
  globalThis.__hosTestSearch = "team=";
  const inbox = () => <ShellProvider><Sidebar slug="acme" /><MailboxPage /></ShellProvider>;
  const { rerender } = renderWithProviders(inbox(), { company: company() });
  await screen.findByRole("link", { name: "Inbox, 2 unread conversations" });
  globalThis.__hosTestSearch = `team=&item=${thread.id}`;
  rerender(inbox());
  await screen.findByRole("link", { name: "Inbox, 1 unread conversation" });
  expect(screen.getByRole("button", { name: /All.*1 unread/ })).toBeVisible();
  expect(screen.getByRole("button", { name: /Needs action.*2/ })).toBeVisible();
  globalThis.__hosTestSearch = "team=video";
  rerender(inbox());
  await waitFor(() => expect(screen.getByRole("link", { name: "Inbox" })).toBeVisible());
  expect(screen.getByRole("button", { name: "All" })).toBeVisible();
});

it("opens on the current team and lets the boss switch teams or see all teams in the same view", async () => {
  const support = { ...settings, teamSlug: "support", subject: "Choose a support policy" };
  mockFetch(routes(review, [
    { path: `/api/v1/companies/${ids.company}/teams`, body: { items: [
      team({ slug: "video", name: "Video team" }), team({ id: uid(98), slug: "support", name: "Support" }),
    ] } },
    { path: root + "/conversations", body: { items: [review(), support], aliases: {} } },
  ]));
  rememberLastTeam("acme", "support");
  const user = userEvent.setup();
  const { rerender } = renderWithProviders(<MailboxPage />, { company: company() });
  await screen.findByRole("button", { name: /Choose a support policy/ });
  const filter = screen.getByRole("combobox", { name: "Team" });
  expect(filter).toHaveValue("support");
  expect(screen.queryByRole("button", { name: /Review the Gopher trailer/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Needs action · 1" })).toBeVisible();

  globalThis.__hosTestSearch = "view=required&team=support";
  rerender(<MailboxPage />);
  await user.selectOptions(filter, "video");
  expect(useRouter().push).toHaveBeenLastCalledWith("/c/acme/inbox?view=required&team=video", { scroll: false });
  globalThis.__hosTestSearch = "view=required&team=video";
  rerender(<MailboxPage />);
  expect(screen.getByRole("button", { name: /Review the Gopher trailer/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: /Choose a support policy/ })).toBeNull();
  await user.selectOptions(filter, "All teams");
  expect(useRouter().push).toHaveBeenLastCalledWith("/c/acme/inbox?view=required&team=", { scroll: false });
  globalThis.__hosTestSearch = "view=required&team=";
  rerender(<MailboxPage />);
  expect(screen.getByRole("button", { name: "Needs action · 2" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: /Review the Gopher trailer/ }));
  expect(useRouter().push).toHaveBeenLastCalledWith(`/c/acme/inbox?view=required&team=&item=${uid(1)}`, { scroll: false });
  globalThis.__hosTestSearch = "";
  rerender(<MailboxPage />);
  expect(filter).toHaveValue("support");

  globalThis.__hosTestSearch = `item=${review().id}`;
  rerender(<MailboxPage />);
  expect(filter).toHaveValue("video");
  expect(await screen.findByRole("textbox", { name: "Reply to Publisher" })).toBeVisible();
});

it("keeps the two asks separate and opens the mapped thread with scoped evidence and a single reply", async () => {
  const calls = mockFetch(routes(review, [
    { path: path(uid(1)) + "/act", method: "POST", body: { messageId: null, attemptId: uid(32), status: "accepted" } },
  ]));
  const user = userEvent.setup();
  const { rerender } = renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByRole("button", { name: "Needs action · 2" })).toBeInTheDocument();
  const row = await screen.findByRole("button", { name: /Publisher.*Video team.*Review the Gopher trailer.*shorter cut is ready/ });
  expect(within(row).getByLabelText("Unread")).toBeVisible();
  expect(await screen.findByRole("button", { name: /Choose the title/ })).toBeInTheDocument();
  expect(calls.every((call) => !call.url.endsWith("/read"))).toBe(true);

  globalThis.__hosTestSearch = `view=required&item=question:${uid(32)}`;
  rerender(<MailboxPage />);
  const pane = screen.getByRole("article", { name: "Inbox message" });
  await waitFor(() => expect(within(pane).getByText("revised", { selector: "strong" })).toBeVisible());
  expect(await within(pane).findByRole("link", { name: /View source task.*ACME-1/ })).toBeVisible();
  expect(within(pane).getByRole("link", { name: "Deliverable · version 1" })).toHaveAttribute("href", `/c/acme/work/${uid(3)}?revision=${uid(71)}`);
  expect(within(pane).getByLabelText("Trailer cut 1")).toHaveAttribute("src", `${path(uid(1))}/attachments/${uid(41)}/content`);
  expect(within(pane).getByLabelText("Trailer cut 2")).toHaveAttribute("src", `${path(uid(1))}/attachments/${uid(42)}/content`);
  expect(within(pane).getByRole("link", { name: `Open preview · ${previewUrl}` })).toHaveAttribute("href", previewUrl);
  await user.click(within(pane).getByText("Read draft"));
  expect(within(pane).getByText("versioned draft", { selector: "strong" })).toBeVisible();
  expect(within(pane).getAllByRole("textbox")).toHaveLength(1);
  expect(within(pane).queryByRole("button", { name: "Decline" })).toBeNull();
  expect(within(pane).getByRole("textbox", { name: "Reply to Publisher" })).toBeVisible();
  await user.click(within(pane).getByRole("button", { name: "Approve for publishing" }));
  expect(calls.find((call) => call.url.endsWith("/act"))?.body).toMatchObject({ action: "approve", attemptId: uid(32), input: { shownRevision: uid(72) } });
  expect(calls.filter((call) => call.url.endsWith("/read"))).toEqual([
    { method: "PUT", url: path(uid(1)) + "/read", body: { messageId: uid(22) } },
  ]);
});

it("holds a rejected reply draft for explicit resend after the attempt changes", async () => {
  let thread = review();
  const calls = mockFetch(routes(() => thread, [{
    path: path(uid(1)) + "/reply", method: "POST", status: 409,
    body: () => {
      thread = { ...thread, currentAttemptId: null, hasOpenAttempt: false, needsAction: false, actions: [] };
      return apiError("conflict", "This request changed");
    },
  }]));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  const user = userEvent.setup();
  renderWithProviders(<MailboxPage />, { company: company() });
  const reply = await screen.findByRole("textbox", { name: "Reply to Publisher" });
  await user.type(reply, "Which voice did you use?");
  await user.click(screen.getByRole("button", { name: "Send reply" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("This request changed");
  const acknowledge = await screen.findByRole("button", { name: "Keep reply for this update" });
  expect(reply).toHaveValue("Which voice did you use?");
  expect(screen.getByRole("button", { name: "Send reply" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Approve for publishing" })).not.toBeInTheDocument();
  await user.click(acknowledge);
  await user.click(screen.getByRole("button", { name: "Send reply" }));
  expect(calls.filter((call) => call.url.endsWith("/reply")).map((call) => call.body)).toEqual([
    expect.objectContaining({ body: "Which voice did you use?", expectedAttemptId: uid(32) }),
    expect.objectContaining({ body: "Which voice did you use?", expectedAttemptId: null }),
  ]);
});

it("returns focus to the selected row when using Back on a phone", async () => {
  const original = window.matchMedia;
  window.matchMedia = jest.fn().mockReturnValue({ matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn() });
  try {
    mockFetch(routes(review));
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(<MailboxPage />, { company: company() });
    await screen.findByRole("button", { name: /Review the Gopher trailer/ });
    globalThis.__hosTestSearch = `item=${uid(1)}`;
    rerender(<MailboxPage />);
    const back = await screen.findByRole("button", { name: /Back to inbox/ });
    await user.click(back);
    globalThis.__hosTestSearch = "";
    await act(async () => rerender(<MailboxPage />));
    await waitFor(() => expect(screen.getByRole("button", { name: /Review the Gopher trailer/ })).toHaveFocus());
  } finally {
    window.matchMedia = original;
  }
});

it("plays each option's scoped example and sends the selected structured answer", async () => {
  const thread = {
    ...review(),
    messages: [{
      ...cut(2, true), review: null, body: "Here are the two narration samples.",
      attachments: [
        { id: uid(10), contentUrl: "", contentType: "audio/mpeg", filename: "Voice A" },
        { id: uid(11), contentUrl: "", contentType: "audio/mpeg", filename: "Voice B" },
      ],
      examples: [
        { artifactId: uid(12), attachmentId: uid(10), label: "Adam" },
        { artifactId: uid(13), attachmentId: uid(11), label: "Sam" },
      ],
    }],
    interaction: {
      id: uid(14), companyId: ids.company, taskId: ids.task1, title: "Which voice?",
      kind: "questions", status: "pending", delivery: "not_applicable", deliveredAt: null,
      sourceRunId: null, changesRequested: 0, pendingSince: createdAt, updatedAt: createdAt,
      requestedByAgentId: sender.id, createdAt, resolvedAt: null, resolvedBy: null,
      result: {}, payload: {
        questions: [{
          id: "voice", prompt: "Which voice?", options: [
            { id: "adam", label: "Adam", artifactId: uid(12) }, { id: "sam", label: "Sam", artifactId: uid(13) },
          ],
        }],
      },
    },
    actions: [{ key: "respond", label: "Answer", capability: "decisions:answer" }],
  } satisfies RequestThreadDetail;
  const calls = mockFetch(routes(() => thread, [{
    path: path(uid(1)) + "/act", method: "POST", body: { messageId: null, attemptId: uid(32), status: "answered" },
  }]));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  const user = userEvent.setup();
  renderWithProviders(<MailboxPage />, { company: company() });

  expect(await screen.findByLabelText("Adam", { selector: "audio" })).toHaveAttribute("src", `${path(uid(1))}/attachments/${uid(10)}/content`);
  expect(screen.getByLabelText("Sam", { selector: "audio" })).toHaveAttribute("src", `${path(uid(1))}/attachments/${uid(11)}/content`);
  expect(screen.queryByRole("button", { name: "Approve for publishing" })).toBeNull();
  await user.click(screen.getByRole("radio", { name: "Sam" }));
  await user.click(screen.getByRole("button", { name: "Answer" }));
  expect(calls.find((call) => call.url.endsWith("/act"))?.body).toMatchObject({
    action: "respond", input: { answers: [{ questionId: "voice", optionIds: ["sam"] }] },
  });
});

it("keeps evidence and hides decision inputs for a viewer", async () => {
  const thread = { ...review(), actions: [], needsAction: false };
  const viewer = me();
  viewer.memberships = viewer.memberships.map((membership) => ({ ...membership, role: "viewer" }));
  mockFetch(routes(() => thread, [{ path: "/api/v1/me", body: viewer }]));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });

  expect(await screen.findByLabelText("Trailer cut 2")).toBeVisible();
  expect(await screen.findByText(/You can read this conversation/)).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Approve for publishing" })).toBeNull();
});

it("offers one skip action on an optional connection that also surfaces as feedback", async () => {
  const request = interaction({ kind: "confirmation", title: "Connect video hosting", payload: {
    setup: true, optional: true, prompt: "Connect video hosting.", details: "", acceptLabel: "I connected it", rejectLabel: "Decline",
  } });
  const thread = { ...review(), subject: request.title, interaction: request, messages: [], actions: [
    { key: "accept", label: "I connected it", capability: "decisions:answer" },
    { key: "reject", label: "Decline", capability: "decisions:answer" },
  ] } satisfies RequestThreadDetail;
  const invitation = { id: request.id, taskId: ids.task1, identifier: "ACME-1", connection: true, teamSlug: "video",
    sender: "Publisher", subject: request.title, course: "", question: "Connect?", outcome: null, at: createdAt, agentId: sender.id };
  const taskBase = `/api/v1/companies/${ids.company}/tasks/${ids.task1}`;
  const calls = mockFetch(routes(() => thread, [
    { path: root + "/conversations", body: { items: [thread], aliases: { [request.id]: thread.id } } },
    { path: root + "/feedback", body: { items: [invitation] } },
    { path: taskBase, body: taskDetail({ setupSlotKey: "hosting" }) },
    { path: taskBase + "/interactions", body: { items: [request] } },
    { path: taskBase + "/connect", body: { taskId: ids.task1, slotKey: "hosting", label: "Video hosting", purpose: "Publish videos",
      optional: true, teamName: "Video", picked: null, suggested: "youtube", connection: null,
      tools: { kind: "video-hosting", label: "Video hosting", tools: [{ identity: "youtube", name: "YouTube", logo: null, connected: false,
        ways: [{ kind: "browser", signInUrl: "https://youtube.com" }] }] } } },
    { path: path(thread.id) + "/act", method: "POST", body: { messageId: null, attemptId: thread.currentAttemptId, status: "refused" } },
  ]));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  const user = userEvent.setup();
  expect(await screen.findByRole("button", { name: "Sign in to YouTube" })).toBeVisible();
  expect(screen.queryByRole("button", { name: /^(Decline|Dismiss|Not now)$/ })).toBeNull();
  expect(screen.getByText("Connection options").closest("details")).not.toHaveAttribute("open");
  await user.click(screen.getByText("Connection options"));
  expect(screen.getByRole("button", { name: "I connected it" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Skip this connection" }));
  expect(calls.find(call => call.url.endsWith("/act"))?.body).toMatchObject({ action: "reject", attemptId: thread.currentAttemptId });
});

it("keeps optional feedback dismissible without adding it to Needs action", async () => {
  const invitation = {
    id: uid(80), taskId: ids.task1, identifier: "ACME-1", connection: false, teamSlug: "video", sender: "Publisher",
    subject: "Notes for the next trailer", course: "The team will keep recording.", question: "Any notes?", outcome: null, at: createdAt,
    agentId: sender.id,
  };
  const thread = { ...review(), subject: invitation.subject, hasOpenAttempt: true, needsAction: false, actions: [], messages: [] };
  const calls = mockFetch(routes(() => thread, [
    { path: root + "/conversations", body: { items: [thread], aliases: { [invitation.id]: thread.id } } },
    { path: root + "/feedback", body: () => ({ items: [invitation] }) },
    { path: root + "/feedback/" + invitation.id, method: "POST", status: 204 },
  ]));
  globalThis.__hosTestSearch = `view=feedback&item=${invitation.id}`;
  const user = userEvent.setup();
  renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByRole("button", { name: "Needs action · 0" })).toBeVisible();
  await waitFor(() => expect(screen.getByRole("button", { name: "Dismiss" })).toBeEnabled());
  await user.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(calls.find((call) => call.method === "POST")?.body).toEqual({ body: null });
});

it("keeps an account that the team is verifying out of Resolved before a conversation is selected", async () => {
  const thread = {
    ...review(), subject: "Connect Gopher", hasOpenAttempt: false, needsAction: false, currentAttemptId: null, actions: [],
  };
  const ask = accessRequest({ id: uid(83), requestThreadId: thread.id, verifying: true });
  const calls = mockFetch(routes(() => thread, [
    { path: root + "/conversations", body: { items: [thread], aliases: { [`access_request:${ask.id}`]: thread.id } } },
    { path: `/api/v1/companies/${ids.company}/access-requests`, body: { items: [ask], browserConnectionId: null } },
  ]));
  globalThis.__hosTestSearch = "view=resolved";
  renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByText("Nothing here yet.")).toBeVisible();
  expect(screen.queryByRole("button", { name: /Connect Gopher/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Needs action · 0" })).toBeVisible();
  expect(calls.some((call) => call.url === path(uid(1)))).toBe(false);
});
