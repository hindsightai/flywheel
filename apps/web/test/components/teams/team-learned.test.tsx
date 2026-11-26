import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { LearnedModel } from "@hindsight-os/shared";
import { api, company, ids, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { businessFunction, functionIds, teamRoutes } from "@/components/teams/test-fixtures";
import { TeamLearned } from "../../../src/components/teams/team-learned";

const learnedUrl = api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/learned`);
const correctionsUrl = api(`/companies/${ids.company}/learned/corrections`);
const pageId = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f01";
const retireUrl = api(`/companies/${ids.company}/pages/${pageId}/retire`);

const whatWorks: LearnedModel = {
  id: `what-works-${functionIds.shorts}`,
  name: "What works",
  content: "## Hooks\n\n- A household name carries a video.\n- Viewers leave when the hook waits too long.",
  lastRefreshedAt: "2026-10-31T07:12:00.000Z",
};
const ford: LearnedModel = { id: `entity-${functionIds.shorts}-ford`, name: "What we know about Ford", content: "The two Ford videos are the best on the channel.", lastRefreshedAt: "2026-10-31T11:45:00.000Z" };
const mine: LearnedModel = { id: `person-${ids.operator}`, name: "What Chris sends back, and why", content: "Chris sends back an ending that comes too fast.", lastRefreshedAt: null };

function renderLearned(items: LearnedModel[] = [whatWorks, ford, mine]) {
  const calls = mockFetch([
    { path: learnedUrl, body: { items } },
    { method: "POST", path: correctionsUrl, body: (body: { modelId: string }) => ({ documentId: "correction:019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a77", modelId: body.modelId }) },
    { path: api("/me"), body: me() },
  ]);
  renderWithProviders(<TeamLearned functions={[businessFunction()]} />, { company: company() });
  return { calls };
}

const cardOf = async (name: string) => (await screen.findByRole("heading", { name })).closest("[data-testid='learned-model']") as HTMLElement;

/** Plan Task M6, PRD 4.15.3 and 4.15.4: the pages of the function, after the fixed models. */
const teamPage: LearnedModel = {
  id: "fake-page-model-1",
  name: "Which openings hold viewers (openings)",
  content: "Openings with a number held viewers. 4 events, last on 2026-11-10.",
  lastRefreshedAt: "2026-11-16T08:00:00.000Z",
  tags: ["fn:shorts", "kind:result"],
  page: { id: pageId, kind: "team", team: true },
};
const serverPage: LearnedModel = { id: "fake-page-model-2", name: "What moves views", content: "", lastRefreshedAt: null, tags: ["fn:shorts", "measure:views"], page: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f02", kind: "north-star", team: false } };

describe("TeamLearned pages", () => {
  it("lists each page with its tags, Correct, and Retire for a team page only", async () => {
    const calls = mockFetch([
      { path: learnedUrl, body: { items: [whatWorks, serverPage, teamPage] } },
      { method: "POST", path: retireUrl, body: { id: pageId } },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamLearned functions={[businessFunction()]} />, { company: company() });
    const team = await cardOf("Which openings hold viewers (openings)");
    expect(within(team).getByTestId("learned-tags")).toHaveTextContent("kind:result");
    expect(within(team).getByRole("button", { name: "Correct this" })).toBeInTheDocument();
    const server = await cardOf("What moves views");
    expect(within(server).getByTestId("learned-tags")).toHaveTextContent("measure:views");
    expect(within(server).queryByRole("button", { name: "Retire" })).toBeNull();
    expect(within(await cardOf("What works")).queryByTestId("learned-tags")).toBeNull();
    fireEvent.click(within(team).getByRole("button", { name: "Retire" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === retireUrl)).toBe(true));
  });
});

describe("TeamLearned", () => {
  /** The guide of 2026-11-02: a closed model shows a plain summary in two lines. Full read shows the Markdown. */
  it("lists each model with a plain summary and its refresh time, and Full read shows the markdown", async () => {
    renderLearned();
    const block = await screen.findByTestId("team-learned");
    expect(within(block).getByRole("heading", { name: "What the team learned" })).toBeInTheDocument();
    const works = await cardOf("What works");
    expect(within(works).getByText(/^Refreshed /)).toBeInTheDocument();
    expect(within(works).getByTestId("learned-summary")).toHaveTextContent("A household name carries a video.");
    expect(within(works).queryByTestId("markdown")).toBeNull();
    fireEvent.click(within(works).getByRole("button", { name: "Full read" }));
    // Jest replaces the renderer with one that prints the source.
    expect(within(works).getByTestId("markdown")).toHaveTextContent("A household name carries a video.");
    expect(within(await cardOf("What we know about Ford")).getByText("The two Ford videos are the best on the channel.")).toBeInTheDocument();
    expect(within(await cardOf("What Chris sends back, and why")).getByText("Not refreshed yet.")).toBeInTheDocument();
    expect(within(block).getByText("Hindsight reads your correction on the next refresh.")).toBeInTheDocument();
  });

  /** Task 9: on the function page a model opens short, as the mock draws it. "Full read" opens the rest. */
  it("opens each model short, and Full read shows all of it", async () => {
    renderLearned();
    const works = await cardOf("What works");
    const content = within(works).getByTestId("learned-content");
    expect(content).toHaveAttribute("data-expanded", "false");
    fireEvent.click(within(works).getByRole("button", { name: "Full read" }));
    expect(content).toHaveAttribute("data-expanded", "true");
    fireEvent.click(within(works).getByRole("button", { name: "Show less" }));
    expect(content).toHaveAttribute("data-expanded", "false");
  });

  it("sends a correction in the person's words, and thanks the person", async () => {
    const { calls } = renderLearned();
    const card = await cardOf("What we know about Ford");
    fireEvent.click(within(card).getByRole("button", { name: "Correct this" }));
    fireEvent.change(within(card).getByLabelText("What is wrong here? Write what is true."), { target: { value: "The second Ford video has 5,644 views, not 6,000." } });
    fireEvent.click(within(card).getByRole("button", { name: "Send" }));
    expect(await within(card).findByText("Sent. The team learns this on the next refresh.")).toBeInTheDocument();
    const sent = calls.filter((call) => call.method === "POST" && call.url === correctionsUrl);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toEqual({ businessFunctionId: functionIds.shorts, modelId: ford.id, text: "The second Ford video has 5,644 views, not 6,000." });
  });

  it("does not send an empty correction", async () => {
    renderLearned();
    const card = await cardOf("What works");
    fireEvent.click(within(card).getByRole("button", { name: "Correct this" }));
    expect(within(card).getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("offers no way to turn a lesson into a rule", async () => {
    renderLearned();
    const card = await cardOf("What works");
    expect(within(card).queryByRole("button", { name: /rule/i })).not.toBeInTheDocument();
  });

  it("says nothing is learned yet when the team has no model", async () => {
    renderLearned([]);
    expect(await screen.findByText("Nothing learned yet. The team learns from verdicts, reviews, results and look-backs.")).toBeInTheDocument();
    expect(screen.queryByTestId("learned-model")).not.toBeInTheDocument();
  });
});

describe("What the team learned, with nothing learned", () => {
  /** Task 9: the block is off the team dashboard, so this test renders it alone. */
  it("shows the empty state when nothing is learned yet", async () => {
    mockFetch([{ path: api("/me"), body: me() }, ...teamRoutes()]);
    renderWithProviders(<TeamLearned functions={[businessFunction()]} />, { company: company() });
    const block = await screen.findByTestId("team-learned");
    expect(await within(block).findByText("Nothing learned yet. The team learns from verdicts, reviews, results and look-backs.")).toBeInTheDocument();
  });
});
