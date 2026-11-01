import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { LearnedModel } from "@hindsight-os/shared";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { businessFunction, functionIds, teamRoutes } from "@/components/teams/test-fixtures";
import { TeamDashboard } from "./team-dashboard";
import { firstLineOf, TeamLearned } from "./team-learned";

const learnedUrl = api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/learned`);
const correctionsUrl = api(`/companies/${ids.company}/learned/corrections`);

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
  const onMakeRule = jest.fn();
  renderWithProviders(<TeamLearned functions={[businessFunction()]} onMakeRule={onMakeRule} />, { company: company() });
  return { calls, onMakeRule };
}

const cardOf = async (name: string) => (await screen.findByRole("heading", { name })).closest("[data-testid='learned-model']") as HTMLElement;

describe("TeamLearned", () => {
  it("lists each model with its content as markdown and its refresh time", async () => {
    renderLearned();
    const block = await screen.findByTestId("team-learned");
    expect(within(block).getByRole("heading", { name: "What the team learned" })).toBeInTheDocument();
    const works = await cardOf("What works");
    expect(within(works).getByText(/^Refreshed /)).toBeInTheDocument();
    // The content goes to the markdown renderer. Jest replaces the renderer with one that prints the source.
    expect(within(works).getByTestId("markdown")).toHaveTextContent("A household name carries a video.");
    expect(within(await cardOf("What we know about Ford")).getByText("The two Ford videos are the best on the channel.")).toBeInTheDocument();
    expect(within(await cardOf("What Chris sends back, and why")).getByText("Not refreshed yet.")).toBeInTheDocument();
    expect(within(block).getByText("Hindsight reads your correction on the next refresh.")).toBeInTheDocument();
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

  it("makes a rule from the first line when nothing is selected", async () => {
    const { onMakeRule } = renderLearned();
    const card = await cardOf("What works");
    fireEvent.click(within(card).getByRole("button", { name: "Make this a rule" }));
    expect(onMakeRule).toHaveBeenCalledWith("Hooks", functionIds.shorts);
  });

  it("makes a rule from the text the person selected in the model", async () => {
    const { onMakeRule } = renderLearned();
    const card = await cardOf("What works");
    const line = "Viewers leave when the hook waits too long.";
    const source = within(card).getByTestId("markdown").firstChild as Text;
    const start = source.data.indexOf(line);
    const range = document.createRange();
    range.setStart(source, start);
    range.setEnd(source, start + line.length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.click(within(card).getByRole("button", { name: "Make this a rule" }));
    expect(onMakeRule).toHaveBeenCalledWith(line, functionIds.shorts);
    selection.removeAllRanges();
  });

  it("says nothing is learned yet when the team has no model", async () => {
    renderLearned([]);
    expect(await screen.findByText("Nothing learned yet. The team learns from verdicts, reviews, results and look-backs.")).toBeInTheDocument();
    expect(screen.queryByTestId("learned-model")).not.toBeInTheDocument();
  });
});

describe("firstLineOf", () => {
  it("drops the markdown marks of the first line with text", () => {
    expect(firstLineOf("\n## Hooks\n- a")).toBe("Hooks");
    expect(firstLineOf("- **A household name** carries a video.")).toBe("A household name carries a video.");
    expect(firstLineOf("1. Name the source.")).toBe("Name the source.");
    expect(firstLineOf("   ")).toBe("");
  });
});

describe("Make this a rule, on the team page", () => {
  it("opens the Rules block's add form with the model's line in it", async () => {
    mockFetch([{ path: api("/me"), body: me() }, ...teamRoutes({ learned: { [functionIds.shorts]: [whatWorks] } })]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    const card = await cardOf("What works");
    expect(screen.queryByTestId("add-rule")).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole("button", { name: "Make this a rule" }));
    const form = await screen.findByTestId("add-rule");
    expect(within(screen.getByTestId("team-rules")).getByTestId("add-rule")).toBe(form);
    expect(within(form).getByLabelText("The rule")).toHaveValue("Hooks");
    expect(within(form).getByLabelText("Where it applies")).toHaveValue(functionIds.shorts);
    fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByTestId("add-rule")).not.toBeInTheDocument());
  });

  it("shows the empty state on the team page when nothing is learned yet", async () => {
    mockFetch([{ path: api("/me"), body: me() }, ...teamRoutes()]);
    renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
    const block = await screen.findByTestId("team-learned");
    expect(await within(block).findByText("Nothing learned yet. The team learns from verdicts, reviews, results and look-backs.")).toBeInTheDocument();
  });
});
