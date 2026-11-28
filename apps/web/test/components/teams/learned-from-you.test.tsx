import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { LearnedRuleList, RepeatRate } from "@hindsight-os/shared";
import { api, company, ids } from "@test/fixtures";
import { apiError, mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { rule } from "@/components/teams/test-fixtures";
import { LearnedFromYou } from "../../../src/components/teams/learned-from-you";

const TEAM = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7b01";
const removedKey = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7c03";
const learnedUrl = api(`/companies/${ids.company}/rules/learned?teamId=${TEAM}`);
const rateUrl = api(`/companies/${ids.company}/rules/repeat-rate?teamId=${TEAM}&days=30`);

const list = (): LearnedRuleList => ({ removed: [{ key: removedKey, rule: rule({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7d03", act: null, text: "Post at noon.", status: "dropped" }) }] });

const render = (body: LearnedRuleList = list(), rate: RepeatRate = { days: 30, notes: 20, repeated: 3 }) => {
  const calls = mockFetch([
    { path: learnedUrl, body },
    { path: rateUrl, body: rate },
    { method: "POST", path: new RegExp(`/rules/[0-9a-f-]+/restore$`), status: 200, body: rule() },
  ]);
  renderWithProviders(<LearnedFromYou teamId={TEAM} />, { company: company() });
  return calls;
};

describe("LearnedFromYou", () => {
  it("lists the removed rules under Removed, and Restore posts the key", async () => {
    const calls = render();
    const user = userEvent.setup();
    const panel = await screen.findByTestId("learned-from-you");
    expect(within(panel).getByRole("heading", { name: "Learned from your notes" })).toBeInTheDocument();
    const removed = await screen.findByTestId("learned-removed");
    expect(within(removed).getByText("Post at noon.")).toBeInTheDocument();
    await user.click(within(removed).getByRole("button", { name: "Restore the rule: Post at noon." }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === api(`/companies/${ids.company}/rules/${removedKey}/restore`))).toBe(true));
  });

  it("says the rules did not load when the read fails", async () => {
    mockFetch([{ path: learnedUrl, status: 500, body: apiError("internal", "Internal server error") }]);
    renderWithProviders(<LearnedFromYou teamId={TEAM} />, { company: company() });
    const alert = await screen.findByRole("alert", {}, { timeout: 5000 });
    expect(alert).toHaveTextContent(/^The rules from you did not load\./);
    expect(within(screen.getByTestId("learned-from-you")).getByRole("heading", { name: "Learned from your notes" })).toBeInTheDocument();
  });

  it("shows nothing with no removed rule and under 5 notes", async () => {
    const calls = render({ removed: [] }, { days: 30, notes: 4, repeated: 2 });
    await waitFor(() => expect(calls.some((call) => call.url === learnedUrl)).toBe(true));
    await waitFor(() => expect(calls.some((call) => call.url === rateUrl)).toBe(true));
    expect(screen.queryByTestId("learned-from-you")).toBeNull();
  });

  it("says how often the person repeated themself in the last 30 days", async () => {
    render();
    expect(await screen.findByTestId("repeat-rate")).toHaveTextContent("You repeated yourself 3 of 20 times in the last 30 days.");
  });

  it("says it right for 1 repeat of 5 notes", async () => {
    render(list(), { days: 30, notes: 5, repeated: 1 });
    expect(await screen.findByTestId("repeat-rate")).toHaveTextContent("You repeated yourself 1 of 5 times in the last 30 days.");
  });

  it("shows the repeat rate with no removed rule", async () => {
    render({ removed: [] });
    expect(await screen.findByTestId("repeat-rate")).toHaveTextContent("You repeated yourself 3 of 20 times in the last 30 days.");
    expect(screen.queryByTestId("learned-removed")).toBeNull();
  });

  it("shows no repeat rate under 5 notes", async () => {
    const calls = render(list(), { days: 30, notes: 4, repeated: 2 });
    await screen.findByTestId("learned-from-you");
    await waitFor(() => expect(calls.some((call) => call.url === rateUrl)).toBe(true));
    expect(screen.queryByTestId("repeat-rate")).toBeNull();
    expect(screen.queryByText(/You repeated yourself/)).toBeNull();
  });
});
