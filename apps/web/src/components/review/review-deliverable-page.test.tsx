import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Task, TaskInteraction } from "@hindsight-os/shared";
import { api, comment, company, ids, me, taskDetail } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { approvalId, assetId, businessFunction, deliverable, deliverableTaskId, sendOutRequest, teamRoutes, withTrait } from "@/components/teams/test-fixtures";
import { ReviewDeliverablePage } from "./review-deliverable-page";

/** The Ford video, held at its rule: in review, with the `approve` request that sends it out pending. */
const held = (overrides: Partial<Task> = {}) => taskDetail({ ...deliverable({ status: "in_review", completedAt: null, assignee: { kind: "agent", id: ids.cmo }, ...overrides }) });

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
  { method: "POST" as const, path: api(`/companies/${ids.company}/interactions/${approvalId}/accept`), body: sendOutRequest({ status: "accepted" }) },
  { method: "POST" as const, path: api(`/companies/${ids.company}/interactions/${approvalId}/request-change`), body: sendOutRequest({ status: "change_requested", changesRequested: 1 }) },
  ...teamRoutes({ groups: [], ...extra }),
];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}, key = "MEDA-387") => {
  const calls = mockFetch(routes(extra));
  renderWithProviders(<ReviewDeliverablePage taskId={key} />, { company: company() });
  return calls;
};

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
    expect(await screen.findByText("The closing line names 1913 on screen.")).toBeInTheDocument();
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
   * Decision 2: a function that reviews no output has no review screen.
   *
   * The task and its file are the same as in every test above. Only the trait changes, and the screen sends
   * the person to the task rather than drawing a player and two buttons.
   */
  it("has no review screen for a function that reviews no output", async () => {
    render({ functions: [withTrait(businessFunction(), "reviewableOutput", false)] });
    expect(await screen.findByText("Nothing here is reviewed")).toBeInTheDocument();
    expect(screen.queryByTestId("deliverable-video")).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Open the task" })).toHaveAttribute("href", "/c/acme/tasks/MEDA-387");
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
    const reviewed = sendOutRequest({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f49", title: "Review Ford's $5 day", status: "accepted", payload: { title: "Review Ford's $5 day", effect: { kind: "complete_task", taskId: deliverableTaskId } }, resolvedAt: "2026-10-29T09:00:00.000Z" });
    mockFetch(routes({}, held(), [reviewed, ...requestsOf()]));
    renderWithProviders(<ReviewDeliverablePage taskId="MEDA-387" />, { company: company() });
    expect(await screen.findByText("Review Ford's $5 day")).toBeInTheDocument();
    expect(screen.queryByText("Nobody has signed it off yet.")).toBeNull();
  });
});
