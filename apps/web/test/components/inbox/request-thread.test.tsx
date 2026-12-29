import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RequestThreadDetail, RequestThreadMessage } from "@hindsightai/shared";
import { accessRequest, agent, comment, company, ids, interaction, me, taskDetail } from "@test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { useRouter } from "@/i18n/navigation";
import { rememberLastTeam } from "@/lib/last-team";
import { team } from "@/components/teams/test-fixtures";
import { Sidebar } from "@/components/shell/sidebar";
import { ShellProvider } from "@/components/shell/shell-context";
import { paletteColorForSeed } from "@/components/agent-character/colors";
import { DocumentReader, SharedDocumentCard } from "@/components/inbox/document-reader";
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
    { path: /\/interactions\/[^/]+\/document-review$/, body: { target: null } },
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

it("shows the original purchasing choice beside a returned approval", async () => {
  globalThis.__hosTestSearch = `item=${uid(1)}`;
  const terms = "Use two suppliers for the pilot.";
  const answer = "Both vendors can deliver this month.";
  const messages = [cut(1, false), cut(2, true)].map(({ review: _review, ...message }, index) => ({
    ...message, body: index ? answer : terms, attachments: [],
  }));
  const thread = { ...review(), messages, interaction: interaction({ kind: "approve", payload: {
    title: "Choose the purchasing model", decisionTermsMessageId: messages[0]!.id,
  } }) };
  mockFetch(routes(() => thread));
  renderWithProviders(<MailboxPage />, { company: company() });
  const heading = await screen.findByRole("heading", { name: /record agreement.*choose the purchasing model/i });
  expect(heading.parentElement).toHaveTextContent(terms);
  expect(screen.getByText(answer)).toBeVisible();
});

it("keeps the bound delivery effect in the reader even when the agent promises publication", async () => {
  globalThis.__hosTestSearch = `item=${uid(1)}&attempt=${uid(32)}&revision=${uid(72)}`;
  const message = { ...cut(2, true), body: "I will publish this now." };
  const thread = { ...review(), messages: [message], interaction: interaction({ kind: "approve", payload: {
    title: "Ready", effect: { kind: "send_out", taskId: ids.task1, scope: {
      operation: "manual_handoff", blocker: null, policyId: uid(4), planRevisionId: uid(5), identityId: null,
      evidenceType: "report", destination: "Owner", account: "owner", actor: "owner", method: "manual", connectionId: null,
    } },
  } }) };
  mockFetch(routes(() => thread));
  renderWithProviders(<MailboxPage />, { company: company() });
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("You’ll deliver this version yourself.");
  const note = within(dialog).getByText(message.body);
  expect(note).toBeVisible();
  expect(note.closest("[data-review-body]")).toBeNull();
  expect(note.closest("header")).toBeNull();
  expect(note.compareDocumentPosition(within(dialog).getByText("versioned draft")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("shows system-authored handoff terms in the linked version reader", async () => {
  globalThis.__hosTestSearch = `item=${uid(1)}&attempt=${uid(32)}&revision=${uid(72)}`;
  const thread = review();
  const message = thread.messages[1]!;
  message.sender = { ...message.sender, kind: "system", id: null, role: "System" };
  message.body = "After approval, you deliver this draft yourself.";
  mockFetch(routes(() => thread));
  renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByRole("dialog")).toHaveTextContent(message.body);
});

it("opens the document for the exact review linked from an alert", async () => {
  globalThis.__hosTestSearch = `item=${uid(1)}&attempt=${uid(32)}&revision=${uid(72)}`;
  mockFetch(routes(review));
  renderWithProviders(<MailboxPage />, { company: company() });
  const reader = await screen.findByRole("dialog");
  expect(reader).toHaveTextContent("versioned draft");
  expect(reader).toHaveTextContent("The revised trailer is ready.");
  expect(reader).not.toHaveTextContent("The first trailer is ready.");
});

it.each([[31, 71], [32, 71]])("keeps a stale alert from opening another review", async (attempt, revision) => {
  globalThis.__hosTestSearch = `item=${uid(1)}&attempt=${uid(attempt)}&revision=${uid(revision)}`;
  mockFetch(routes(review));
  renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByRole("link", { name: "Open current conversation" })).toHaveAttribute("href", expect.stringContaining("item=" + uid(1)));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.queryByRole("button", { name: /approve/i })).toBeNull();
});

it("opens an editable team update addressed to the lead without sending it or replacing another draft", async () => {
  globalThis.__hosTestSearch = `team=video&item=compose&updateFrom=${ids.writer}`;
  const recipient = agent({ id: ids.writer, title: "Producer" });
  const existing = `inbox-draft:${me().user.id}:${ids.company}:compose`;
  sessionStorage.setItem(existing, "Unsent question");
  const calls = mockFetch(routes(review, [
    { path: `/api/v1/companies/${ids.company}/agents`, body: { items: [recipient] } },
  ]));
  renderWithProviders(<MailboxPage />, { company: company() });
  await waitFor(() => expect(screen.getByRole("combobox", { name: "To" })).toHaveTextContent("Producer"));
  const body = screen.getByLabelText("Message", { exact: true });
  expect(body).toHaveValue("How are we doing, and what’s coming up next?");
  await userEvent.setup().type(body, " Any risks?");
  expect(body).toHaveValue("How are we doing, and what’s coming up next? Any risks?");
  expect(sessionStorage.getItem(existing)).toBe("Unsent question");
  expect(calls.some(call => call.method === "POST")).toBe(false);
});

it("restores a new message draft and sends it to the selected agent with its assigned avatar", async () => {
  globalThis.__hosTestSearch = "view=all&team=video&item=compose";
  const recipient = agent({ id: ids.writer, title: "Editor", avatarSeed: "composer-color" });
  const calls = mockFetch(routes(review, [
    { path: `/api/v1/companies/${ids.company}/agents`, body: { items: [recipient] } },
    { path: `/api/v1/companies/${ids.company}/teams`, body: { items: [team({ slug: "video", name: "Video team", agentIds: [recipient.id] })] } },
    { path: root + "/threads", method: "POST", body: { id: uid(61) } },
  ]));
  const user = userEvent.setup();
  const mount = () => renderWithProviders(<MailboxPage />, { company: company() });
  const first = mount();
  const picker = await screen.findByRole("combobox", { name: "To" });
  await user.click(picker);
  const option = within(screen.getByRole("group", { name: "Video team" })).getByRole("option", { name: "Editor" });
  const image = "/agents/" + paletteColorForSeed(recipient.avatarSeed!).name + ".png";
  expect(option.querySelector("img")).toHaveAttribute("src", image);
  await user.click(option);
  expect(picker.querySelector("img")).toHaveAttribute("src", image);
  const approval = screen.getByRole("checkbox", { name: "Require my approval to finish this work" });
  expect(approval).not.toBeChecked();
  await user.click(approval);
  await user.type(screen.getByLabelText("Subject"), "Publishing schedule");
  await user.type(screen.getByLabelText("Message", { exact: true }), "When does it go live?");
  await user.click(screen.getByRole("button", { name: "Close" }));
  first.unmount();
  globalThis.__hosTestSearch = "view=all&team=video";
  const second = mount();
  const row = await screen.findByRole("button", { name: /Draft Publishing schedule/ });
  await user.click(row);
  expect(useRouter().push).toHaveBeenLastCalledWith("/c/acme/inbox?view=all&team=video&item=compose", { scroll: false });
  globalThis.__hosTestSearch += "&item=compose";
  second.rerender(<MailboxPage />);
  expect(screen.getByLabelText("Subject")).toHaveValue("Publishing schedule");
  expect(screen.getByRole("checkbox", { name: "Require my approval to finish this work" })).toBeChecked();
  expect(screen.getByLabelText("Message", { exact: true })).toHaveValue("When does it go live?");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(calls.find(call => call.method === "POST" && call.url.endsWith("/threads"))?.body).toMatchObject({
    agentId: recipient.id, requireAcceptance: true, subject: "Publishing schedule", body: "When does it go live?", deliveryKey: expect.any(String),
  }));
  await waitFor(() => expect(screen.queryByText("Draft saved in this tab")).toBeNull());
});

it("interleaves a private reply with related review turns and opens the original review link", async () => {
  const child = review();
  child.messages[0]!.createdAt = "2026-12-03T13:00:00.000Z";
  child.messages[1]!.createdAt = "2026-12-03T15:00:00.000Z";
  const home = { kind: "private", id: uid(7), introductionFor: null, subject: "Our conversation", preview: "",
    agentId: ids.writer, role: "Editor", team: "Video team", teamSlug: "video", updatedAt: createdAt, unread: false, decisions: [child] };
  const messages = [comment({ id: uid(10), author: { kind: "user", id: ids.operator }, body: "Can you shorten it?", createdAt })];
  mockFetch(routes(() => child, [
    { path: root + "/conversations", body: { items: [home], aliases: { [child.id]: home.id } } },
    { path: path(home.id), body: { ...home, messages } },
  ]));
  globalThis.__hosTestSearch = `team=video&item=${child.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  const answer = await screen.findByText("Can you shorten it?");
  const first = await screen.findByText("first", { selector: "strong" });
  const revised = await screen.findByText("revised", { selector: "strong" });
  expect(first.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(answer.compareDocumentPosition(revised) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("puts the pending decision and reply box below later private messages", async () => {
  const child = review();
  child.messages[1]!.review = null;
  const home = { kind: "private", id: uid(7), introductionFor: null, subject: "Inspection", preview: "",
    agentId: ids.writer, role: "Publisher", team: "Video team", teamSlug: "video", updatedAt: createdAt, unread: false, decisions: [child] };
  const messages = [comment({ author: { kind: "agent", id: ids.writer }, body: "The checklist is ready.", createdAt: "2026-12-03T15:00:00.000Z" })];
  mockFetch(routes(() => child, [
    { path: root + "/conversations", body: { items: [home] } },
    { path: path(home.id), body: { ...home, messages } },
  ]));
  globalThis.__hosTestSearch = `item=${home.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  const last = await screen.findByText("The checklist is ready.");
  const reply = await screen.findByRole("textbox", { name: "Reply to Publisher" });
  expect(last.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(last.compareDocumentPosition(screen.getByRole("button", { name: "Approve for publishing" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("keeps consecutive private replies individually attributed and timestamped", async () => {
  const thread = {
    kind: "private", id: uid(7), introductionFor: null, subject: "Where is the guide?", preview: "",
    agentId: ids.writer, role: "Editor", team: "Video team", teamSlug: "video", updatedAt: createdAt, unread: false,
  };
  const agent = { kind: "agent", id: ids.writer } as const;
  const messages = [
    comment({ id: uid(10), author: { kind: "user", id: ids.operator }, body: "Can I see the guide?" }),
    comment({ id: uid(11), author: agent, body: "The draft is ready.", sharedDocument: { title: "Style guide", body: "Use **short titles**." }, createdAt }),
    comment({ id: uid(12), author: agent, body: "I also added a diagram.", createdAt: "2026-12-03T14:00:12.000Z" }),
  ];
  mockFetch(routes(review, [
    { path: root + "/conversations", body: { items: [thread] } },
    { path: path(thread.id), body: { ...thread, messages } },
  ]));
  globalThis.__hosTestSearch = `team=video&item=${thread.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByRole("article", { name: "You" })).toHaveTextContent(messages[0]!.body);
  const replies = screen.getAllByRole("article", { name: "Editor" });
  expect(replies).toHaveLength(2);
  for (const [index, reply] of replies.entries()) {
    const message = messages[index + 1]!;
    expect(reply).toHaveTextContent(message.body);
    expect(reply.querySelector("time")).toHaveAttribute("datetime", message.createdAt);
  }
  await userEvent.click(within(replies[0]!).getByRole("button", { name: "Read full document" }));
  const reader = within(screen.getByRole("dialog", { name: "Style guide" }));
  expect(reader.getByText("short titles", { selector: "strong" })).toBeVisible();
  expect(reader.queryByRole("button", { name: /approve/i })).toBeNull();
});

it("keeps read requests in the action count and scopes it to the selected team", async () => {
  let thread = review();
  mockFetch(routes(() => thread, [
    { path: root + "/conversations", body: () => ({ items: [thread, { ...settings, teamSlug: "support" }] }) },
    { path: path(thread.id) + "/read", method: "PUT", status: 204, body: () => { thread = { ...thread, unread: false }; } },
  ]));
  globalThis.__hosTestPathname = "/c/acme/inbox";
  globalThis.__hosTestSearch = "team=";
  const inbox = () => <ShellProvider><Sidebar slug="acme" /><MailboxPage /></ShellProvider>;
  const { rerender, client } = renderWithProviders(inbox(), { company: company() });
  await screen.findByRole("link", { name: "Inbox, 2 unread or action-required messages" });
  globalThis.__hosTestSearch = `team=&item=${thread.id}`;
  rerender(inbox());
  expect(await screen.findByRole("button", { name: /All.*1 unread/ })).toBeVisible();
  expect(screen.getByRole("link", { name: "Inbox, 2 unread or action-required messages" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Needs action · 2" })).toBeVisible();
  globalThis.__hosTestSearch = "team=video";
  rerender(inbox());
  await waitFor(() => expect(screen.getByRole("link", { name: "Inbox, 1 unread or action-required message" })).toBeVisible());
  expect(screen.getByRole("button", { name: "All" })).toBeVisible();
  thread = { ...thread, needsAction: false, hasOpenAttempt: false };
  await act(async () => { await client.invalidateQueries({ queryKey: ["company", ids.company, "mail-conversations"] }); });
  expect(await screen.findByRole("link", { name: "Inbox" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Needs action · 0" })).toBeVisible();
});

it.each([
  ["Request changes", "request_changes", "Changes requested · Waiting on Publisher"],
  ["Ask a question", "question", "Waiting on Publisher"],
  ["Reply to Publisher", "reply", "Waiting on Publisher"],
] as const)("hands the turn back with %s and counts each actionable or unread thread once", async (label, intent, waiting) => {
  const initial = { ...review(), unread: false, interaction: interaction({ kind: "approve", payload: { title: "Approve checklist" } }) };
  let thread: RequestThreadDetail = initial;
  const calls = mockFetch(routes(() => thread, [
    { path: root + "/conversations", body: () => ({ items: [thread] }) },
    { path: path(thread.id) + "/reply", method: "POST", body: () => {
      thread = { ...thread, waitingReason: intent, currentAttemptId: null, interaction: null, actions: [], hasOpenAttempt: false, needsAction: false };
      return { messageId: uid(44), attemptId: initial.currentAttemptId, status: "answered" };
    } },
    { path: path(thread.id) + "/read", method: "PUT", status: 204, body: () => { thread = { ...thread, unread: false }; } },
  ]));
  globalThis.__hosTestPathname = "/c/acme/inbox";
  globalThis.__hosTestSearch = `item=${thread.id}`;
  const inbox = () => <ShellProvider><Sidebar slug="acme" /><MailboxPage /></ShellProvider>;
  const { client, rerender } = renderWithProviders(inbox(), { company: company() });
  const user = userEvent.setup();
  if (intent !== "reply") await user.click(await screen.findByRole("button", { name: "Review version 2" }));
  await user.click(await screen.findByRole("button", { name: label }));
  await user.type(screen.getByRole("textbox", { name: label }), "Please check the totals.");
  await user.click(screen.getByRole("button", { name: "Send reply" }));
  expect(calls.find(call => call.url.endsWith("/reply"))?.body).toMatchObject({ body: "Please check the totals.", expectedAttemptId: initial.currentAttemptId, intent });
  expect(await screen.findByText(waiting, { selector: '[role="status"]' })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Approve for publishing" })).toBeNull();
  expect(await screen.findByRole("link", { name: "Inbox" })).toBeVisible();
  globalThis.__hosTestSearch = "";
  rerender(inbox());
  thread = { ...thread, unread: true, preview: "Checking the totals." };
  const reload = () => act(async () => { await client.invalidateQueries({ queryKey: ["company", ids.company, "mail-conversations"] }); });
  await reload();
  expect(await screen.findByRole("link", { name: "Inbox, 1 unread or action-required message" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Needs action · 0" })).toBeVisible();
  thread = { ...initial, unread: true };
  await reload();
  expect(screen.getByRole("link", { name: "Inbox, 1 unread or action-required message" })).toBeVisible();
  expect(await screen.findByRole("button", { name: "Needs action · 1" })).toBeVisible();
  globalThis.__hosTestSearch = `item=${thread.id}`;
  rerender(inbox());
  await waitFor(() => expect(thread.unread).toBe(false));
  expect(await screen.findByRole("button", { name: "Needs action · 1" })).toBeVisible();
});

it("puts an older read request ahead of a newer unread update and labels only the request", async () => {
  const update = { ...settings, needsAction: false, hasOpenAttempt: false };
  mockFetch(routes(review, [
    { path: root + "/conversations", body: { items: [update, { ...review(), unread: false }] } },
  ]));
  renderWithProviders(<MailboxPage />, { company: company() });
  const request = await screen.findByRole("button", { name: /Review the Gopher trailer/ });
  const info = screen.getByRole("button", { name: /Choose the title/ });
  expect(request.compareDocumentPosition(info) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(request).getByText("Needs action")).toBeVisible();
  expect(within(info).queryByText("Needs action")).toBeNull();
  expect(within(info).getByRole("img", { name: "Unread" })).toBeVisible();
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
  expect(filter).toHaveTextContent("Support");
  expect(screen.queryByRole("button", { name: /Review the Gopher trailer/ })).toBeNull();
  expect(await screen.findByRole("button", { name: "Needs action · 1" })).toBeVisible();

  globalThis.__hosTestSearch = "view=required&team=support";
  rerender(<MailboxPage />);
  await user.click(filter);
  expect(screen.getByRole("option", { name: "Support" })).toHaveAttribute("data-state", "checked");
  await user.click(screen.getByRole("option", { name: "Video team" }));
  expect(useRouter().push).toHaveBeenLastCalledWith("/c/acme/inbox?view=required&team=video", { scroll: false });
  globalThis.__hosTestSearch = "view=required&team=video";
  rerender(<MailboxPage />);
  expect(screen.getByRole("button", { name: /Review the Gopher trailer/ })).toBeVisible();
  expect(screen.queryByRole("button", { name: /Choose a support policy/ })).toBeNull();
  await user.click(filter);
  await user.click(screen.getByRole("option", { name: "All teams" }));
  expect(useRouter().push).toHaveBeenLastCalledWith("/c/acme/inbox?view=required&team=", { scroll: false });
  globalThis.__hosTestSearch = "view=required&team=";
  rerender(<MailboxPage />);
  expect(screen.getByRole("button", { name: "Needs action · 2" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: /Review the Gopher trailer/ }));
  expect(useRouter().push).toHaveBeenLastCalledWith(`/c/acme/inbox?view=required&team=&item=${uid(1)}`, { scroll: false });
  globalThis.__hosTestSearch = "";
  rerender(<MailboxPage />);
  expect(filter).toHaveTextContent("Support");

  globalThis.__hosTestSearch = `item=${review().id}`;
  rerender(<MailboxPage />);
  expect(filter).toHaveTextContent("Video team");
  expect(await screen.findByRole("button", { name: "Reply to Publisher" })).toBeVisible();
});

it("keeps an expired question in Resolved and takes its old All link there", async () => {
  const thread = { ...review(), expiredFeedback: true, unread: false, needsAction: false, hasOpenAttempt: false, currentAttemptId: null, actions: [] };
  mockFetch(routes(() => thread));
  globalThis.__hosTestSearch = `view=all&team=video&item=${thread.id}`;
  const { rerender } = renderWithProviders(<MailboxPage />, { company: company() });
  await waitFor(() => expect(useRouter().replace).toHaveBeenCalledWith(
    `/c/acme/inbox?view=resolved&team=video&item=${thread.id}`, { scroll: false }));
  expect(await screen.findByText("Feedback window closed. No answer is needed.")).toBeVisible();
  expect(screen.queryByText(/Ask an administrator if you need to reply/)).toBeNull();
  expect(screen.queryByRole("button", { name: /Review the Gopher trailer/ })).toBeNull();
  globalThis.__hosTestSearch = "view=resolved&team=video";
  rerender(<MailboxPage />);
  expect(await screen.findByRole("button", { name: /Review the Gopher trailer.*Feedback window closed/ })).toBeVisible();
});

it("opens a closed Needs action link in Resolved so the boss can read the explanation", async () => {
  globalThis.__hosTestSearch = `view=required&team=video&item=question:${uid(32)}`;
  mockFetch(routes(() => ({ ...review(), needsAction: false, hasOpenAttempt: false, currentAttemptId: null, actions: [] })));
  renderWithProviders(<MailboxPage />, { company: company() });
  await waitFor(() => expect(useRouter().replace).toHaveBeenCalledWith(
    `/c/acme/inbox?view=resolved&team=video&item=${uid(1)}`, { scroll: false }));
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
  await user.click(within(pane).getByRole("button", { name: "Review version 2" }));
  const reader = within(await screen.findByRole("dialog"));
  expect(reader.getByText("versioned draft", { selector: "strong" })).toBeVisible();
  expect(reader.queryByRole("button", { name: "Decline" })).toBeNull();
  await user.click(reader.getByRole("button", { name: "Reply to Publisher" }));
  expect(reader.getAllByRole("textbox")).toHaveLength(1);
  await user.click(reader.getByRole("button", { name: "Cancel" }));
  await user.click(reader.getByRole("button", { name: "Approve for publishing" }));
  expect(calls.find((call) => call.url.endsWith("/act"))?.body).toMatchObject({ action: "approve", attemptId: uid(32), input: { shownRevision: uid(72) } });
  expect(calls.filter((call) => call.url.endsWith("/read"))).toEqual([
    { method: "PUT", url: path(uid(1)) + "/read", body: { messageId: uid(22) } },
  ]);
});

it("offers publication for the current article and keeps its earlier version readable", async () => {
  const article = (n: number, current: boolean) => {
    const message = cut(n, current);
    return { ...message, attachments: [], review: { ...message.review!, title: "Fall planting guide", assetId: null,
      mediaArtifactId: null, markdown: current ? "Revised planting dates." : "Original planting dates." } };
  };
  const thread = { ...review(), subject: "May I publish the guide?", messages: [article(1, false), article(2, true)] };
  mockFetch(routes(() => thread));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  const user = userEvent.setup();
  renderWithProviders(<MailboxPage />, { company: company() });
  const old = await screen.findByRole("button", { name: "Read full document" });
  const revised = screen.getByRole("button", { name: "Review version 2" });
  await user.click(old!);
  const first = within(screen.getByRole("dialog"));
  expect(first.getByText("Original planting dates.")).toBeVisible();
  expect(first.queryByRole("button", { name: /approve/i })).toBeNull();
  await user.click(first.getByRole("button", { name: "Close" }));
  await user.click(revised!);
  const current = within(screen.getByRole("dialog"));
  expect(current.getByText("Revised planting dates.")).toBeVisible();
  expect(current.getByRole("link", { name: "Open preview" })).toHaveAttribute("href", previewUrl);
  expect(current.getByRole("button", { name: "Approve for publishing" })).toBeEnabled();
});

it("shows the actual plan including checks and responsibilities alongside the decision", () => {
  const commitment = "The first payroll audit is due Friday. We will check it weekly and send the report to you until Finance connects the ledger.";
  renderWithProviders(<DocumentReader title="Plan" body={commitment + "\n\n## Staffing\nTwo reviewers.\n\n## Checks\nReconcile totals."}
    inlinePlan slug="acme" open={false} onOpenChange={() => {}} footer={null} />, { company: company() });
  expect(screen.getByText(commitment)).toBeVisible();
  expect(screen.getByText("Two reviewers.")).toBeVisible();
  expect(screen.getByText("Reconcile totals.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Open plan" })).toBeVisible();
  expect(screen.queryByText("Staffing · Checks")).toBeNull();
});

it("previews an outline without splicing section headings into the text", async () => {
  const document = { title: "Policy", body: "# Policy\n\nLast revised Monday\n\n## Scope\nApplies to all staff.\n\n## Exceptions\nAsk your manager." };
  renderWithProviders(<SharedDocumentCard document={document} slug="acme" />, { company: company() });
  expect(screen.getByText("Scope · Exceptions")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Read full document" }));
  expect(within(screen.getByRole("dialog")).getByText("Ask your manager.")).toBeVisible();
});

it("opens a shared reference separately from the work being approved", async () => {
  const current = cut(2, true);
  const thread = { ...review(), messages: [{ ...current, sharedDocument: { title: "Editorial guide", body: "Prefer **short titles**." } }] };
  mockFetch(routes(() => thread));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  const primary = await screen.findByRole("button", { name: "Review version 2" });
  const reference = screen.getByText("View reference · Editorial guide");
  expect(reference.closest("details")).not.toHaveAttribute("open");
  expect(screen.queryByRole("button", { name: "Approve for publishing" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Request changes" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Ask a question" })).toBeNull();
  await userEvent.click(reference);
  expect(screen.getByText("short titles", { selector: "strong" })).toBeVisible();
  await userEvent.click(primary);
  expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Approve for publishing" })).toBeEnabled();
});

it("opens the pinned task document in the reader and approves that revision", async () => {
  const revisionId = uid(80);
  const message = { ...cut(2, true), attachments: [], review: null, document: {
    title: "Style guide", body: "Keep titles short.", previousBody: null, documentId: uid(81), revisionId, revisionNumber: 3, decisionVersion: revisionId,
  } };
  const thread = { ...review(), messages: [message] };
  const calls = mockFetch(routes(() => thread, [{
    path: path(thread.id) + "/act", method: "POST", body: { messageId: null, attemptId: uid(32), status: "accepted" },
  }]));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  await userEvent.click(await screen.findByRole("button", { name: "Read full document" }));
  const reader = within(screen.getByRole("dialog", { name: "Style guide" }));
  expect(reader.getByText("Keep titles short.")).toBeVisible();
  expect(reader.getByText(/version 3/i)).toBeVisible();
  await userEvent.click(reader.getByRole("button", { name: /approve/i }));
  expect(calls.find(({ url }) => url.endsWith("/act"))?.body).toMatchObject({ input: { shownDocument: revisionId } });
});

it.each([true, false])("submits inbox edits with an explicit document pin (%s)", async (pinned) => {
  const revisionId = uid(80);
  const documentId = uid(81);
  const document = { documentId, revisionId, revisionNumber: 3, title: "Style guide" };
  const snapshot = { title: document.title, body: "Keep titles short.", previousBody: null };
  const request = interaction({ kind: "approve", payload: { title: "Review the guide", ...(pinned ? { reviewedDocument: document } : { subject: { ...snapshot, kind: "document" } }) } });
  const message = { ...cut(2, true), attachments: [], review: null, document: {
    ...(pinned ? document : {}), ...snapshot, decisionVersion: revisionId,
  }, sharedDocument: { title: snapshot.title, body: snapshot.body } };
  const thread = { ...review(), interaction: request, messages: [message] };
  const calls = mockFetch(routes(() => thread, [{
    path: path(thread.id) + "/reply", method: "POST", body: { messageId: uid(87), attemptId: thread.currentAttemptId, status: "open" },
  }, {
    path: `/api/v1/companies/${ids.company}/interactions/${request.id}/document-review`,
    body: { target: { ...document, body: message.document.body, attemptId: thread.currentAttemptId, previousBody: null, previousReviewerRevisionId: null, priorAnnotationIds: [] } },
  }, {
    path: `/api/v1/companies/${ids.company}/interactions/${request.id}/document-review`,
    method: "POST", body: { ...request, status: "accepted" },
  }]));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  const reviewButton = await screen.findByRole("button", { name: "Review version 3" });
  expect(screen.queryByRole("button", { name: "Read full document" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Request changes" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Ask a question" })).toBeNull();
  await userEvent.click(reviewButton);
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Ask a question" }));
  await userEvent.type(screen.getByRole("textbox", { name: "Ask a question" }), "Where is the source?");
  await userEvent.click(screen.getByRole("button", { name: "Send reply" }));
  await waitFor(() => expect(calls.find(call => call.url.endsWith("/reply"))?.body).toMatchObject({
    intent: "question", expectedAttemptId: thread.currentAttemptId,
  }));
  await userEvent.click(await screen.findByRole("button", { name: "Review version 3" }));
  const reader = within(screen.getByRole("dialog", { name: document.title }));
  const user = userEvent.setup();
  await user.click(await reader.findByRole("button", { name: "Edit" }));
  const input = reader.getByRole("textbox", { name: "Edit document text" });
  await user.clear(input);
  await user.type(input, "Keep the qualifier.");
  expect(calls.some(call => call.method === "POST" && call.url.endsWith("/document-review"))).toBe(false);
  await user.click(reader.getByRole("button", { name: "Approve edited version" }));
  await waitFor(() => expect(calls.filter(call => call.method === "POST" && call.url.endsWith("/document-review"))).toMatchObject([{
    body: { revisionId, attemptId: thread.currentAttemptId, body: "Keep the qualifier.", outcome: "approve", comments: [] },
  }]));
});

it("closes an outdated reader and approves the newly opened document snapshot", async () => {
  const message = cut(2, true);
  const proposal = (body: string, decisionVersion: string) => ({
    ...message, review: null, attachments: [], document: { title: "Pilot", body, previousBody: null, decisionVersion },
  });
  const thread = { ...review(), messages: [proposal("Two weeks.", "first")], actions: [
    { key: "approve", label: "Approve", capability: "decisions:answer" as const },
  ] };
  const calls = mockFetch(routes(() => thread, [{
    path: path(thread.id) + "/act", method: "POST", body: { messageId: null, attemptId: uid(32), status: "accepted" },
  }]));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  const user = userEvent.setup();
  const { client } = renderWithProviders(<MailboxPage />, { company: company() });
  await user.click(await screen.findByRole("button", { name: "Read full document" }));
  expect(within(screen.getByRole("dialog")).getByText("Two weeks.")).toBeVisible();
  thread.messages = [proposal("Four weeks.", "second")];
  await act(async () => { await client.invalidateQueries({ queryKey: ["company", ids.company, "mail-conversations"] }); });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("button", { name: "Approve document" })).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Read full document" }));
  const reader = within(screen.getByRole("dialog"));
  expect(reader.getByText("Four weeks.")).toBeVisible();
  await user.click(reader.getByRole("button", { name: "Approve document" }));
  expect(calls.find(({ url }) => url.endsWith("/act"))?.body).toMatchObject({ input: { shownDocument: "second" } });
});

it("keeps one reply draft across the reader and thread on a feedback-only proposal", async () => {
  const proposal = { ...cut(2, true), review: null, attachments: [],
    document: { title: "Support pilot", body: "## Staffing\n\nOne person each week.", previousBody: null } };
  const thread = { ...review(), messages: [proposal], subject: "Any feedback on the pilot?", needsAction: false, actions: [] };
  const calls = mockFetch(routes(() => thread, [{
    path: path(thread.id) + "/reply", method: "POST", body: { messageId: uid(86), attemptId: uid(32), status: "answered" },
  }]));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  const user = userEvent.setup();
  renderWithProviders(<MailboxPage />, { company: company() });
  await user.click(await screen.findByRole("button", { name: "Read full document" }));
  const reader = within(await screen.findByRole("dialog", { name: "Support pilot" }));
  expect(reader.queryByRole("button", { name: /approve|decline/i })).toBeNull();
  await user.click(reader.getByRole("button", { name: "Reply to Publisher" }));
  await user.type(reader.getByRole("textbox"), "Who covers Friday?");
  await user.click(reader.getByRole("button", { name: "Close" }));
  expect(screen.getByRole("textbox")).toHaveValue("Who covers Friday?");
  await user.click(screen.getByRole("button", { name: "Send reply" }));
  expect(calls.filter(({ url }) => url.endsWith("/reply")).map(({ body }) => body)).toEqual([
    expect.objectContaining({ body: "Who covers Friday?", expectedAttemptId: uid(32) }),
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
  await user.click(await screen.findByRole("button", { name: "Reply to Publisher" }));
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

it.each(["Answer", "Write a reply"])("plays scoped examples and submits the question using %s", async (mode) => {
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
    source: { kind: "interaction", id: uid(14) },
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
    actions: [{ key: "respond", label: "Answer", optional: true, capability: "decisions:answer" }],
  } satisfies RequestThreadDetail;
  const calls = mockFetch(routes(() => thread, [{
    path: root + "/feedback", body: { items: [{ id: uid(14), taskId: ids.task1, identifier: "ACME-1", connection: false, teamSlug: "video",
      sender: "Publisher", subject: "Which voice?", course: "", question: "Which voice?", outcome: null, agentId: sender.id, at: createdAt }] },
  }, {
    path: path(uid(1)) + "/reply", method: "POST", body: { messageId: uid(44), attemptId: uid(32), status: "answered" },
  }, {
    path: path(uid(1)) + "/act", method: "POST", body: { messageId: null, attemptId: uid(32), status: "answered" },
  }]));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  const user = userEvent.setup();
  renderWithProviders(<MailboxPage />, { company: company() });

  expect(await screen.findByLabelText("Adam", { selector: "audio" })).toHaveAttribute("src", `${path(uid(1))}/attachments/${uid(10)}/content`);
  expect(screen.getByLabelText("Sam", { selector: "audio" })).toHaveAttribute("src", `${path(uid(1))}/attachments/${uid(11)}/content`);
  expect(screen.queryByRole("button", { name: "Approve for publishing" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  await user.click(screen.getByRole("radio", { name: "Sam" }));
  await user.click(screen.getByRole("button", { name: "Write a reply" }));
  expect(screen.queryByRole("button", { name: "Answer" })).toBeNull();
  await user.type(screen.getByRole("textbox"), "Could we try another voice?");
  if (mode === "Write a reply") {
    await user.click(screen.getByRole("button", { name: "Send reply" }));
    expect(calls.find(call => call.url.endsWith("/reply"))?.body).toMatchObject({ body: "Could we try another voice?", expectedAttemptId: thread.currentAttemptId });
    expect(calls.some(call => call.url.endsWith("/act"))).toBe(false);
    return;
  }
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getByRole("radio", { name: "Sam" })).toBeChecked();
  expect(calls.some(call => call.method === "POST")).toBe(false);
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

it.each(["verifying", "replyReceived"] as const)("keeps a pending account with %s out of Resolved before a conversation is selected", async (phase) => {
  const thread = {
    ...review(), subject: "Connect Gopher", hasOpenAttempt: false, needsAction: false, currentAttemptId: null, actions: [],
  };
  const ask = accessRequest({ id: uid(83), requestThreadId: thread.id, [phase]: true });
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

it.each([
  ["manual_handoff", "Approve for manual delivery"],
  ["upload_draft", "Approve draft upload"],
  ["publish", "Authorize publication"],
  ["task_artifact", "Accept artifact"],
] as const)("shows the bound %s decision when the message asks for something else", async (operation, label) => {
  globalThis.__hosTestSearch = `view=all&team=video&item=${uid(1)}`;
  const request = interaction({ kind: "approve", payload: {
    title: "Please say yes", ...(operation === "task_artifact"
      ? { reviewScope: { kind: "task_artifact", artifactId: uid(6) } }
      : { effect: { kind: "send_out", taskId: ids.task1, scope: { operation, blocker: null, policyId: uid(4), planRevisionId: uid(5), identityId: null, evidenceType: "report",
        ...(operation === "manual_handoff"
          ? { destination: "Owner", account: "owner", actor: "owner", method: "manual", connectionId: null }
          : { destination: "Client Portal", account: "Acme", actor: "stage_owner", method: "connector", connectionId: uid(6) }) } } }),
  } });
  const message: RequestThreadMessage = { ...cut(2, true), body: "Release all files now.", review: null, attachments: [] };
  const thread = { ...review(), interaction: request, subject: "Approve everything", messages: [message] };
  mockFetch(routes(() => thread));
  renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByRole("button", { name: label })).toBeVisible();
  expect(screen.getByRole("heading", { name: new RegExp(label) })).toBeVisible();
  expect(screen.getByText("Release all files now.")).toBeVisible();
  if (operation === "manual_handoff") expect(screen.getByRole("heading", { name: label })).toBeVisible();
  else if (operation !== "task_artifact") expect(screen.getByRole("heading", { name: new RegExp(label) })).toHaveTextContent("Client Portal (Acme)");
});

it("sends one revision-bound note beside the playable cut and keeps production notes collapsed", async () => {
  const current = cut(2, true);
  const thread = { ...review(), supportsReviewFeedback: true, ownerRole: "Producer", messages: [{
    ...current, review: { ...current.review!, authorizationLabel: "Approve cut for upload", ownerView: { primary: "asset" as const } },
  }] };
  const calls = mockFetch(routes(() => thread, [{
    path: path(thread.id) + "/reply", method: "POST", body: { messageId: uid(91), attemptId: thread.currentAttemptId, status: "answered" },
  }]));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  const reply = await screen.findByRole("button", { name: "Reply to Producer" });
  expect(screen.queryByRole("textbox", { name: "Feedback for the Producer" })).toBeNull();
  await userEvent.setup().click(reply);
  const field = await screen.findByRole("textbox", { name: "Feedback for the Producer" });
  expect(field).toHaveFocus();
  expect(screen.getByLabelText("Trailer cut 2")).toHaveAttribute("controls");
  expect(screen.queryByRole("button", { name: "Approve cut for upload" })).toBeNull();
  const notes = screen.getByText("Evidence and working notes").closest("details")!;
  expect(notes.open).toBe(false);
  const user = userEvent.setup();
  await user.type(field, "Fill the frame. Which shot did you use?");
  await user.click(within(notes).getByText("Evidence and working notes"));
  await user.click(within(notes).getByRole("button", { name: "Review version 2" }));
  const reader = within(screen.getByRole("dialog"));
  expect(reader.getByRole("textbox", { name: "Feedback for the Producer" })).toHaveValue("Fill the frame. Which shot did you use?");
  expect(reader.queryByRole("button", { name: "Approve cut for upload" })).toBeNull();
  await user.click(reader.getByRole("button", { name: "Send feedback" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(calls.filter(call => call.url.endsWith("/reply")).map(call => call.body)).toEqual([expect.objectContaining({
    intent: "feedback", body: "Fill the frame. Which shot did you use?", shownRevisionId: uid(72), expectedAttemptId: uid(32),
  })]);
  expect(calls.filter(call => call.url.endsWith("/act"))).toHaveLength(0);
});

it("shows the custom buyer's pinned quote and purchase terms alongside one decision", async () => {
  const current = cut(2, true);
  const thread = { ...review(), supportsReviewFeedback: true, ownerRole: "Buyer", messages: [{
    ...current, attachments: [], review: { ...current.review!, title: "Supplier quote", assetId: null, previewUrl: null,
      authorizationLabel: "Authorize purchase from North up to $400",
      ownerView: { primary: "selection" as const, sections: [{ heading: "Supplier quote", markdown: "North quoted $380." }],
        fields: [{ name: "Account", value: "Operations" }] } },
  }] };
  mockFetch(routes(() => thread));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByRole("button", { name: "Authorize purchase from North up to $400" })).toBeEnabled();
  expect(screen.getByText("North quoted $380.")).toBeVisible();
  expect(screen.getByText("Operations")).toBeVisible();
  await userEvent.setup().click(screen.getByRole("button", { name: "Reply to Buyer" }));
  expect(screen.getByRole("textbox", { name: "Feedback for the Buyer" })).toBeVisible();
});

it("retains feedback across replacement, permission loss and changing users, and replays a failed Send", async () => {
  let thread = { ...review(), supportsReviewFeedback: true };
  let viewer = me();
  const calls = mockFetch(routes(() => thread, [
    { path: "/api/v1/me", body: () => viewer },
    { path: path(thread.id) + "/reply", method: "POST", status: 500, body: apiError("internal", "Temporary error") },
  ]));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  const user = userEvent.setup();
  const { client } = renderWithProviders(<MailboxPage />, { company: company() });
  const field = () => screen.findByRole("textbox", { name: "Feedback for the Publisher" });
  const send = () => screen.getByRole("button", { name: "Send feedback" });
  await user.click(await screen.findByRole("button", { name: "Reply to Publisher" }));
  await user.type(await field(), "Discard me");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("textbox", { name: "Feedback for the Publisher" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Reply to Publisher" }));
  expect(await field()).toHaveValue("");
  await user.type(await field(), "  Tighten the ending.  ");
  const replacement = cut(3, true);
  thread = { ...thread, messages: [cut(2, false), replacement], currentAttemptId: replacement.attempt!.id };
  await act(async () => { await client.invalidateQueries(); });
  expect(await screen.findByText("Your feedback was for version 2. Review version 3 before sending.")).toBeVisible();
  expect(send()).toBeDisabled();
  const original = viewer;
  viewer = { ...viewer, memberships: viewer.memberships.map(m => ({ ...m, role: "viewer" })) };
  await act(async () => { await client.invalidateQueries(); });
  await waitFor(() => expect(screen.queryByRole("textbox", { name: /Feedback for/ })).toBeNull());
  viewer = { ...original, user: { ...original.user, id: uid(90) } };
  await act(async () => { await client.invalidateQueries(); });
  expect(screen.queryByRole("textbox", { name: "Feedback for the Publisher" })).toBeNull();
  await user.click(await screen.findByRole("button", { name: "Reply to Publisher" }));
  expect(await field()).toHaveValue("");
  viewer = original;
  await act(async () => { await client.invalidateQueries(); });
  await waitFor(() => expect(screen.getByRole("textbox", { name: "Feedback for the Publisher" })).toHaveValue("  Tighten the ending.  "));
  await user.click(screen.getByRole("button", { name: "Use feedback for this version" }));
  await user.click(send());
  expect(await screen.findByRole("alert")).toHaveTextContent("Temporary error");
  await user.click(send());
  const replies = calls.filter(call => call.url.endsWith("/reply"));
  expect(replies).toHaveLength(2);
  expect(replies[0]?.body).toEqual(replies[1]?.body);
  expect(replies[0]?.body).toMatchObject({ expectedAttemptId: uid(33), shownRevisionId: uid(73), body: "  Tighten the ending.  " });
});

it("brings an unsent pre-upgrade reply to the new feedback box with its original binding", async () => {
  const thread = { ...review(), supportsReviewFeedback: true };
  const oldKey = `request-draft:${ids.company}:${ids.operator}:${thread.id}`;
  sessionStorage.setItem(oldKey, JSON.stringify({ body: "Keep the opening.", intent: "request_changes", attempt: uid(31), key: uid(95) }));
  mockFetch(routes(() => thread));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByRole("textbox", { name: "Feedback for the Publisher" })).toHaveValue("Keep the opening.");
  expect(screen.getByRole("button", { name: "Send feedback" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Use feedback for this version" })).toBeVisible();
});

it("keeps approval disabled when the legacy pinned asset is missing", async () => {
  const current = cut(2, true);
  const thread = { ...review(), supportsReviewFeedback: true, messages: [{
    ...current, attachments: [], review: { ...current.review!, ownerView: { primary: "document" as const } },
  }] };
  mockFetch(routes(() => thread));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByRole("button", { name: "Approve for publishing" })).toBeDisabled();
  expect(screen.getByText("The review evidence is unavailable.")).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Feedback for the Publisher" })).toBeEnabled();
});

it.each([true, false])("shows the owner's question and change note once beside a repeated pinned passage (new server: %s)", async supportsReviewFeedback => {
  const passage = "On a clear morning, light reaches the pond at a low angle and reflects off the water before it reaches the camera.";
  const question = "May I send this version to the team?";
  const change = "I kept the last shot. The earlier cut used a different frame.";
  const current = cut(2, true);
  const material = `## Narration\n\n${passage}\n\n## Working notes\n\nKeep the camera still.\n\n${question}`;
  const thread = { ...review(), supportsReviewFeedback, messages: [{
    ...current, attachments: [], body: [question, passage, change].join("\n\n"),
    review: { ...current.review!, assetId: null, markdown: material },
  }] };
  mockFetch(routes(() => thread));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  await waitFor(() => expect(screen.getByText(question)).toBeVisible());
  expect(screen.getByText(change)).toBeVisible();
  expect(screen.queryByText(passage, { exact: true })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Review version 2" }));
  expect(within(screen.getByRole("dialog")).getByText(passage)).toBeVisible();
});

it.each([["agent", false], ["system", false], ["system", true]] as const)("separates the %s goal decision from its original message (replacement %s)", async (kind, replacing) => {
  globalThis.__hosTestSearch = `item=${uid(1)}`;
  const title = "Set the north star: Publishing";
  const change = { statement: "Reach returning readers", body: "Publish weekly.", measureKeys: ["readers"] };
  const ask = { agentId: ids.writer, change, reason: "Keep readers engaged." };
  const approval = interaction({ kind: "approve", requestedByAgentId: ids.writer, title, payload: {
    title, detail: "Confirm this goal.", ruleId: uid(91),
    effect: { kind: "change_north_star", businessFunctionId: ids.functionId, ...ask, asks: [ask] },
    subject: { kind: "north_star", businessFunctionId: ids.functionId, current: replacing ? { statement: "Reach new readers", body: null, measures: [{ key: "readers", name: "Readers" }] } : null,
      proposed: { statement: change.statement, body: change.body, measures: [{ key: "readers", name: "Readers" }] } },
  } });
  const message = (n: number, current: boolean): RequestThreadMessage => ({
    id: uid(n + 20), createdAt, attachments: [], attempt: cut(n, current).attempt,
    sender: kind === "agent" ? sender : { kind, id: null, role: "System", team: sender.team },
    body: current ? "Original proposal and context." : "Earlier proposal.",
  });
  const thread = { ...review(), ...(kind === "system" ? { sender: message(2,true).sender, viaOwner: true } : {}), originTaskIdentifier: "PUB-15", subject: title, interaction: approval, messages: [message(1, false), message(2, true)],
    actions: [{ key: "approve", label: "Approve", capability: "decisions:answer" }, { key: "refuse", label: "Decline", capability: "decisions:answer" }] } satisfies RequestThreadDetail;
  mockFetch(routes(() => thread));
  renderWithProviders(<MailboxPage />, { company: company() });
  const subject = await screen.findByTestId("north-star-proposed");
  if (kind === "system") {
    expect(screen.getByText("Publisher via Flywheel")).toBeVisible();
    expect(screen.getByRole("button", { name: /Publisher via Flywheel.*Set the north star/ })).toBeVisible();
  }
  expect(screen.getByRole("link", { name: /PUB-15/ })).toHaveAttribute("href", expect.stringContaining("/tasks/PUB-15"));
  expect(subject).toHaveTextContent(change.statement);
  expect(subject).toHaveTextContent(change.body);
  expect(subject).toHaveTextContent("Readers");
  expect(screen.getByText(replacing ? /replace the current North Star/ : /before the team writes its plan/)).toBeVisible();
  expect(screen.getByRole("button", { name: replacing ? "Replace North Star" : "Approve North Star" })).toBeEnabled();
  expect(screen.getByText("Earlier proposal.")).toBeVisible();
  expect(screen.queryByText("Original proposal and context.")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Message details" })).toBeNull();
  expect(screen.getByRole("textbox", { name: "Reply to Publisher" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
});

it("keeps the accepted proposal readable after the active interaction disappears", async () => {
  globalThis.__hosTestSearch = `item=${uid(1)}`;
  const thread: RequestThreadDetail = { ...review(), currentAttemptId: null, hasOpenAttempt: false, needsAction: false, actions: [],
    messages: [{ id: uid(22), sender: { kind: "system", id: null, role: "System", team: sender.team }, createdAt,
      body: "Original rule notice", attachments: [], attempt: { id: uid(32), status: "accepted", outcome: "accepted" },
      acceptedSubject: { kind: "north_star", businessFunctionId: ids.functionId, current: null,
        proposed: { statement: "Grow subscriptions", body: "Focus on local readers.", measures: [{ key: "readers", name: "Readers" }] } } }, { id: uid(23), sender: { kind: "user", id: uid(812), role: "Boss", team: null }, createdAt,
      body: "North Star approved.", attachments: [], attempt: null,
      receipt: { kind: "approval", attemptId: uid(32), revisionId: null, selections: [] } }] };
  mockFetch(routes(() => thread));
  renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByTestId("north-star-proposed")).toHaveTextContent("Grow subscriptions");
  expect(screen.getByText("Readers")).toBeVisible();
  expect(screen.queryByText("Original rule notice")).toBeNull();
  expect(screen.getByRole("heading", { name: "North Star approved." })).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Reply to Publisher" }));
  expect(screen.getByRole("textbox", { name: "Reply to Publisher" })).toHaveFocus();
  expect(screen.queryByRole("button", { name: "Approve North Star" })).toBeNull();
});

it.each([["Request changes", "request_changes"], ["Ask a question", "question"]])("sends %s from one inline field with the current attempt", async (label, intent) => {
  globalThis.__hosTestSearch = `item=${uid(1)}`;
  const thread: RequestThreadDetail = { ...review(), subject: "Purchasing policy",
    interaction: interaction({ kind: "approve", payload: { title: "Approve purchasing policy" } }),
    actions: [{ key: "approve", label: "Approve policy", capability: "decisions:answer" }, { key: "refuse", label: "Decline", capability: "decisions:answer" }],
    messages: [{ id: uid(22), sender, createdAt, body: "Please confirm the new limit.", attachments: [], attempt: cut(2, true).attempt }] };
  const calls = mockFetch(routes(() => thread, [{ path: path(thread.id) + "/reply", method: "POST", body: { messageId: uid(44), attemptId: uid(32), status: "superseded" } }]));
  renderWithProviders(<MailboxPage />, { company: company() });
  const user = userEvent.setup();
  expect(await screen.findByRole("button", { name: "Record agreement" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Decline" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
  expect(screen.queryByRole("button", { name: label })).toBeNull();
  const field = screen.getByRole("textbox", { name: "Reply to Publisher" });
  await user.type(field, "Keep the existing limit?");
  expect(field).toHaveFocus();
  expect(screen.queryByRole("button", { name: "Record agreement" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Decline" })).toBeNull();
  await user.click(screen.getByRole("button", { name: label }));
  await waitFor(() => expect(calls.find(c => c.url.endsWith("/reply"))?.body).toMatchObject({ expectedAttemptId: uid(32), intent }));
});

it.each([false, true])("shows the returned document separately only when the reviewed copy changed (edited %s)", async edited => {
  const current = cut(2, true);
  const text = "Our opening paragraph.";
  const original = { ...current, attachments: [], viaOwner: true as const,
    sender: { kind: "system" as const, id: null, role: "System", team: sender.team }, attempt: { ...current.attempt!, status: "accepted" as const, outcome: "approved" },
    review: { ...current.review!, markdown: text, assetId: null, mediaArtifactId: null, previewUrl: null, title: "Report" } };
  const receipt: RequestThreadMessage = {
    id: uid(810), sender: { kind: "user", id: uid(812), role: "Boss", team: null }, body: "Approved.", createdAt,
    attachments: [], attempt: null, review: null,
    receipt: { kind: "approval", attemptId: original.attempt.id, revisionId: current.review!.revisionId, selections: [] },
    document: { title: "Report", body: edited ? "An edited introduction." : text, previousBody: text, revisionId: edited ? uid(811) : current.review!.revisionId },
  };
  const thread = { ...review(), currentAttemptId: null, needsAction: false, hasOpenAttempt: false, actions: [], messages: [original, receipt] };
  mockFetch(routes(() => thread));
  globalThis.__hosTestSearch = `item=${thread.id}`;
  renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByText("Approved.")).toBeVisible();
  expect(screen.getByText("Publisher via Flywheel")).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Read full document" })).toHaveLength(edited ? 2 : 1);
});

it("routes a pending publication to the approved work without reopening approval", async () => {
  const key = `publication:${uid(45)}`;
  globalThis.__hosTestSearch = `view=required&item=${key}`;
  mockFetch(routes(review, [{ path: root, body: { needsActionCount: 1, rows: [{
    key, teamSlug: "video", view: "required", access: null, since: createdAt,
    source: { kind: "publication", title: "Release notes", workProductId: uid(45), revisionId: uid(46) },
  }] } }]));
  renderWithProviders(<MailboxPage />, { company: company() });
  expect(await screen.findByRole("link", { name: "Open approved work" })).toHaveAttribute("href", expect.stringContaining(`/work/${uid(45)}?revision=${uid(46)}`));
  expect(screen.queryByRole("button", { name: /Approve for/ })).toBeNull();
});

it.each([[1280, 1, true], [390, 1, false], [1280, 2, false]] as const)(
  "opens a sole actionable conversation on explicit filter navigation (width %i, count %i)", async (width, count, preview) => {
    const original = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    try {
      globalThis.__hosTestSearch = "view=resolved&team=video";
      const calls = mockFetch(routes(review, [{ path: root + "/conversations", body: { items: [review(), ...(count === 2 ? [settings] : [])], aliases: {} } }]));
      renderWithProviders(<MailboxPage />, { company: company() });
      const action = await screen.findByRole("button", { name: "Needs action · " + count });
      expect(calls.some(c => c.url.endsWith("/read"))).toBe(false);
      await userEvent.click(action);
      expect(useRouter().push).toHaveBeenLastCalledWith("/c/acme/inbox?view=required&team=video" + (preview ? "&item=" + uid(1) : ""), { scroll: false });
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: original });
    }
  },
);

it("keeps the approved work and timing visible without repeating the permission question", async () => {
  globalThis.__hosTestSearch = `item=${uid(1)}`;
  const body = "Reconcile payroll.\n\n## Delivery\nFirst audit on Friday.";
  const thread: RequestThreadDetail = { ...review(), currentAttemptId: null, hasOpenAttempt: false, needsAction: false, actions: [],
    messages: [{ id: uid(22), sender: { kind: "system", id: null, role: "System", team: sender.team }, createdAt,
      body: "Can I start?", attachments: [], attempt: { id: uid(32), status: "accepted", outcome: "accepted" },
      document: { title: "Plan", body, previousBody: null },
      acceptedSubject: { kind: "plan", businessFunctionId: ids.functionId, documentId: uid(48), title: "Plan",
        body, previousBody: null, previousRevisionNumber: null, revisionNumber: 1, hires: [], northStar: null } },
      {id:uid(23), sender: {kind:"user", id:uid(812), role:"Boss", team:null}, createdAt, body:"Plan approved (revision 1).", attachments: [], attempt:null,
        receipt:{kind:"approval",attemptId:uid(32),revisionId:null,selections:[]}}] };
  mockFetch(routes(() => thread));
  renderWithProviders(<MailboxPage />, { company: company() });
  await waitFor(() => expect(screen.getByText("First audit on Friday.")).toBeVisible());
  expect(screen.getByRole("button", { name: "Open plan" })).toBeVisible();
  expect(screen.queryByText("Can I start?")).toBeNull();
  expect(screen.queryByRole("button", { name: "Approve plan" })).toBeNull();
  expect(screen.getAllByText("Reconcile payroll.")).toHaveLength(1);
});

it.each([72,71])("only links the exact accepted document from a resolved review (%s)", async revision => {
  globalThis.__hosTestSearch = `item=${uid(1)}&attempt=${uid(32)}&revision=${uid(72)}`;
  const thread = review();
  const turn = thread.messages[1]!;
  turn.attempt = { id: uid(32), status: "accepted", outcome: "accepted" };
  turn.review!.ownerView = { primary: "document" };
  turn.review!.title = "Safety guide";
  thread.messages.push({ id: uid(90), body: "Approved for delivery", sender, createdAt, attachments: [], review: null, attempt: null,
    receipt: { kind: "approval", attemptId: uid(32), revisionId: uid(revision), selections: [] } });
  mockFetch(routes(() => ({ ...thread, actions: [], needsAction: false, hasOpenAttempt: false, currentAttemptId: null })));
  renderWithProviders(<MailboxPage />, { company: company() });
  if (revision === 72) {
    expect(await screen.findByRole("link", {name:"Open approved version 2"})).toHaveAttribute("href", expect.stringContaining(uid(3)+"?revision="+uid(72)));
  } else {
    expect(await screen.findByText("Open current conversation")).toBeInTheDocument();
    expect(screen.queryByText(/Open approved version/)).toBeNull();
  }
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("offers the opening argument in the Inbox and reserves approval for the document", async () => {
  const current = cut(2, true);
  const thread = { ...review(), supportsReviewFeedback: true, messages: [{
    ...current, body: "The inspection is complete.", attachments: [], review: { ...current.review!, assetId: null, mediaArtifactId: null, previewUrl: null,
      ownerView: { primary: "document" as const }, title: "Maintenance guide",
      markdown: "## Scope\n\nReplace the seal before starting the pump.\n\n## Procedure\n\nInspect the inlet." },
  }] };
  globalThis.__hosTestSearch = `item=${thread.id}`;
  mockFetch(routes(() => thread));
  const user = userEvent.setup();
  renderWithProviders(<MailboxPage />, { company: company() });
  const open = await screen.findByRole("button", { name: "Review version 2" });
  expect(open.compareDocumentPosition(screen.getByText("The inspection is complete.")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByText("Replace the seal before starting the pump.")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Approve for publishing" })).toBeNull();
  await user.click(open);
  expect(within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve for publishing" })).toBeEnabled();
});

it("shows the recorded decision in the list without repeating a past instruction", async () => {
  const thread = {...review(), hasOpenAttempt:false, needsAction:false, currentAttemptId:null, actions:[],
    subject:"Review the maintenance plan", preview:"Plan approved (revision 2).", decisionRecorded:true };
  mockFetch(routes(() => thread));
  globalThis.__hosTestSearch = "view=all";
  renderWithProviders(<MailboxPage />, { company: company() });
  const row = await screen.findByRole("button", { name:/Plan approved/ });
  expect(row).not.toHaveTextContent("Review the maintenance plan");
});

it("uses the team member name when a generic job title would obscure the sender", async () => {
  globalThis.__hosTestSearch = `item=${uid(1)}`;
  const specialist = agent({ id: ids.writer, name: "Evidence reviewer", role: "qa", title: "QA Engineer" });
  const thread = review();
  thread.ownerRole = specialist.title;
  thread.sender = { ...sender, role: specialist.title };
  thread.messages = thread.messages.map(m => ({...m, sender: thread.sender}));
  mockFetch(routes(() => thread, [{ path: `/api/v1/companies/${ids.company}/agents`, body: { items: [specialist] } }]));
  renderWithProviders(<MailboxPage />, {company: company()});
  expect(await screen.findByText("Evidence reviewer · Video team")).toBeVisible();
  expect(screen.getAllByText("Evidence reviewer").length).toBeGreaterThan(0);
});

it("reuses a failed private reply only for the same body and discussion action", async () => {
  const thread = {
    kind: "private", id: uid(7), introductionFor: null, subject: "Field notes", preview: "",
    agentId: ids.writer, role: "Surveyor", team: "Operations", teamSlug: "ops", updatedAt: createdAt,
    unread: false, discussionAction: "pause",
  };
  const calls = mockFetch(routes(review, [
    { path: root + "/conversations", body: { items: [thread] } },
    { path: path(thread.id), body: { ...thread, messages: [] } },
    { path: root + "/threads/" + thread.id, method: "POST", status: 503, body: apiError("unavailable", "Try again") },
  ]));
  globalThis.__hosTestSearch = `view=all&item=${thread.id}`;
  const mount = () => renderWithProviders(<MailboxPage />, { company: company() });
  const page = mount();
  const user = userEvent.setup();
  const send = async () => {
    const button = await screen.findByRole("button", { name: "Send reply" });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    return calls.filter(call => call.method === "POST").at(-1)?.body as { deliveryKey: string };
  };
  await user.click(await screen.findByRole("button", { name: "Reply" }));
  await user.type(screen.getByRole("textbox", { name: "Reply" }), "Check the gate");
  const pause = await send();
  expect(pause).toMatchObject({ assignmentAction: "pause", deliveryKey: expect.any(String) });
  page.unmount();
  mount();
  expect(await send()).toEqual(pause);
  await user.click(screen.getByRole("checkbox", { name: /pause/i }));
  const plain = await send();
  expect(plain.deliveryKey).not.toBe(pause.deliveryKey);
  expect(plain).not.toHaveProperty("assignmentAction");
  await user.type(screen.getByRole("textbox", { name: "Reply" }), " again");
  const edited = await send();
  expect(edited.deliveryKey).not.toBe(plain.deliveryKey);
  expect(await send()).toEqual(edited);
});

it("addresses the current team's lead and identifies each team's lead in the picker", async () => {
  globalThis.__hosTestSearch = "team=video&item=compose";
  const editor = agent({ id: ids.writer, title: "Editor" });
  const producer = agent({ id: uid(92), title: "Producer" });
  const manager = agent({ id: uid(93), title: "Manager" });
  const calls = mockFetch(routes(review, [
    { path: root + "/threads", method: "POST", body: { id: uid(61) } },
    { path: `/api/v1/companies/${ids.company}/agents`, body: { items: [editor, manager, producer] } },
    { path: `/api/v1/companies/${ids.company}/teams`, body: { items: [
      team({ id: uid(98), slug: "support", name: "Support", agentIds: [manager.id], leadAgentId: manager.id }),
      team({ slug: "video", name: "Video team", agentIds: [editor.id, producer.id], leadAgentId: producer.id }),
    ] } },
  ]));
  const user = userEvent.setup();
  const view = renderWithProviders(<MailboxPage />, { company: company() });
  const picker = await screen.findByRole("combobox", { name: "To" });
  await waitFor(() => expect(picker).toHaveTextContent("Producer · Video team"));
  await user.click(picker);
  expect(screen.getByRole("option", { name: /Producer Lead/ })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: /Manager Lead/ })).toBeInTheDocument();
  await user.click(screen.getByRole("option", { name: "Editor" }));
  expect(picker).toHaveTextContent("Editor · Video team");
  globalThis.__hosTestSearch = "team=support&item=compose";
  view.rerender(<MailboxPage />);
  await waitFor(() => expect(screen.getByRole("combobox", { name: "To" })).toHaveTextContent("Manager · Support"));
  await user.type(screen.getByLabelText("Subject"), "Status");
  await user.type(screen.getByLabelText("Message", { exact: true }), "What is open?");
  await user.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(calls.find(call => call.method === "POST" && call.url.endsWith("/threads"))?.body)
    .toMatchObject({ agentId: manager.id }));
  globalThis.__hosTestSearch = `team=video&item=compose&toAgent=${editor.id}`;
  view.rerender(<MailboxPage />);
  await waitFor(() => expect(screen.getByRole("combobox", { name: "To" })).toHaveTextContent("Editor · Video team"));
});
