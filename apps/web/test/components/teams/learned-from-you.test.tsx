import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { LearnedRule, LearnedRuleList, RepeatRate } from "@hindsight-os/shared";
import { api, company, ids } from "@test/fixtures";
import { apiError, mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { functionIds, rule } from "@/components/teams/test-fixtures";
import { LearnedFromYou } from "../../../src/components/teams/learned-from-you";

const TEAM = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7b01";
const keys = { fresh: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7c01", older: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7c02", removed: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7c03" };
const current = { fresh: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7d01", older: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7d02", removed: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7d03" };
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const learnedUrl = api(`/companies/${ids.company}/rules/learned?teamId=${TEAM}`);
const rateUrl = api(`/companies/${ids.company}/rules/repeat-rate?teamId=${TEAM}&days=30`);

const entry = (key: string, createdAt: string, over: Parameters<typeof rule>[0], quote: LearnedRule["newestQuote"]): LearnedRule => ({
  key,
  createdAt,
  rule: rule({ act: null, ...over }),
  newestQuote: quote,
});

const list = (): LearnedRuleList => ({
  items: [
    entry(keys.fresh, daysAgo(2), { id: current.fresh, text: "Never praise a competitor.", timesSaid: 3 }, { quote: "Do not praise Zep again.", taskId: ids.task1, taskIdentifier: "ACME-12", at: daysAgo(1) }),
    entry(keys.older, daysAgo(10), { id: current.older, text: "Use short words.", timesSaid: 1, stageKey: "draft" }, { quote: "Shorter words, please.", taskId: null, taskIdentifier: null, at: daysAgo(10) }),
  ],
  removed: [entry(keys.removed, daysAgo(5), { id: current.removed, text: "Post at noon.", status: "dropped" }, null)],
  stages: [
    { key: "draft", name: "Draft" },
    { key: "review", name: "Review" },
  ],
  roles: [{ key: "writer" }],
});

const render = (body: LearnedRuleList = list(), rate: RepeatRate = { days: 30, notes: 20, repeated: 3 }) => {
  const calls = mockFetch([
    { path: learnedUrl, body },
    { path: rateUrl, body: rate },
    { method: "PATCH", path: new RegExp(`^${api(`/companies/${ids.company}/rules`)}/[0-9a-f-]+$`), body: (change: object) => rule({ ...change }) },
    { method: "POST", path: new RegExp(`/rules/[0-9a-f-]+/(restore|drop)$`), status: 200, body: rule() },
  ]);
  renderWithProviders(<LearnedFromYou teamId={TEAM} functions={[{ id: functionIds.shorts, name: "Example channel" }]} />, { company: company() });
  return calls;
};

const rowOf = async (text: string) => (await screen.findByText(text)).closest("li")!;

describe("LearnedFromYou", () => {
  it("says which agents read each rule: the agents of its function, in its stage", async () => {
    render();
    expect(within(await rowOf("Never praise a competitor.")).getByText("Each agent of Example channel reads this rule on every run.")).toBeInTheDocument();
    expect(within(await rowOf("Use short words.")).getByText("Each agent of Example channel reads this rule on every run in the Draft stage.")).toBeInTheDocument();
  });

  it("lists each rule with its count, its newest quote as a link to its task, and the New mark for 7 days", async () => {
    render();
    const panel = await screen.findByTestId("learned-from-you");
    expect(within(panel).getByRole("heading", { name: /Learned from you/ })).toBeInTheDocument();
    const fresh = await rowOf("Never praise a competitor.");
    expect(within(fresh).getByText("You said this 3 times")).toBeInTheDocument();
    expect(within(fresh).getByRole("link", { name: /Do not praise Zep again\./ })).toHaveAttribute("href", "/c/acme/tasks/ACME-12");
    expect(within(fresh).getByText("New")).toBeInTheDocument();
    expect(within(fresh).getByRole("button", { name: "Edit the rule: Never praise a competitor." })).toBeInTheDocument();
    expect(within(fresh).getByRole("button", { name: "Remove the rule: Never praise a competitor." })).toBeInTheDocument();

    const older = await rowOf("Use short words.");
    // One note said it, so the count line does not show.
    expect(within(older).queryByText(/You said this/)).toBeNull();
    expect(within(older).queryByText("New")).toBeNull();
    // A quote with no task is no link.
    expect(within(older).getByText(/Shorter words, please\./)).toBeInTheDocument();
    expect(within(older).queryByRole("link")).toBeNull();
  });

  it("sends an edit of the text, the stage, the role and the check as one PATCH of the current row", async () => {
    const calls = render();
    const user = userEvent.setup();
    const row = await rowOf("Use short words.");
    await user.click(within(row).getByRole("button", { name: "Edit the rule: Use short words." }));
    const text = within(row).getByLabelText("Rule");
    await user.clear(text);
    await user.type(text, "Use short, plain words.");
    expect(within(row).getByLabelText("Stage")).toHaveValue("draft");
    await user.selectOptions(within(row).getByLabelText("Stage"), "review");
    await user.selectOptions(within(row).getByLabelText("Role"), "writer");
    await user.type(within(row).getByLabelText("Check"), "Are the words short?");
    await user.click(within(row).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((call) => call.method === "PATCH")).toBeDefined());
    const patch = calls.find((call) => call.method === "PATCH")!;
    expect(patch.url).toBe(api(`/companies/${ids.company}/rules/${current.older}`));
    expect(patch.body).toEqual({ text: "Use short, plain words.", stageKey: "review", roleKey: "writer", checkQuestion: "Are the words short?" });
  });

  it("removes a rule through the drop of its current row", async () => {
    const calls = render();
    const user = userEvent.setup();
    const row = await rowOf("Use short words.");
    await user.click(within(row).getByRole("button", { name: "Remove the rule: Use short words." }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url.endsWith(`/rules/${current.older}/drop`))).toBe(true));
  });

  it("lists the removed rules under Removed, and Restore posts the key", async () => {
    const calls = render();
    const user = userEvent.setup();
    const removed = await screen.findByTestId("learned-removed");
    expect(within(removed).getByText("Post at noon.")).toBeInTheDocument();
    await user.click(within(removed).getByRole("button", { name: "Restore the rule: Post at noon." }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === api(`/companies/${ids.company}/rules/${keys.removed}/restore`))).toBe(true));
  });

  it("says the rules did not load when the read fails", async () => {
    mockFetch([{ path: learnedUrl, status: 500, body: apiError("internal", "Internal server error") }]);
    renderWithProviders(<LearnedFromYou teamId={TEAM} />, { company: company() });
    const alert = await screen.findByRole("alert", {}, { timeout: 5000 });
    expect(alert).toHaveTextContent(/^The rules from you did not load\./);
    expect(within(screen.getByTestId("learned-from-you")).getByRole("heading", { name: /Learned from you/ })).toBeInTheDocument();
  });

  it("shows nothing when the team learned no rule from the person", async () => {
    const calls = render({ items: [], removed: [], stages: [], roles: [] });
    await waitFor(() => expect(calls.some((call) => call.url === learnedUrl)).toBe(true));
    expect(screen.queryByTestId("learned-from-you")).toBeNull();
  });

  /** Plan Part K, Task K1: the repeat rate. */
  it("says how often the person repeated themself in the last 30 days", async () => {
    render();
    expect(await screen.findByTestId("repeat-rate")).toHaveTextContent("You repeated yourself 3 of 20 times in the last 30 days.");
  });

  it("says it right for 1 repeat of 5 notes", async () => {
    render(list(), { days: 30, notes: 5, repeated: 1 });
    expect(await screen.findByTestId("repeat-rate")).toHaveTextContent("You repeated yourself 1 of 5 times in the last 30 days.");
  });

  it("shows no repeat rate under 5 notes", async () => {
    const calls = render(list(), { days: 30, notes: 4, repeated: 2 });
    await screen.findByTestId("learned-from-you");
    await waitFor(() => expect(calls.some((call) => call.url === rateUrl)).toBe(true));
    expect(screen.queryByTestId("repeat-rate")).toBeNull();
    expect(screen.queryByText(/You repeated yourself/)).toBeNull();
  });
});
