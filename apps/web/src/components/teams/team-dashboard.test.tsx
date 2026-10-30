import { screen, waitFor, within } from "@testing-library/react";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import {
  businessFunction,
  caseFunction,
  deliverable,
  functionIds,
  invoice,
  kpi,
  kpiIds,
  kpiReading,
  measureIds,
  sreFunction,
  teamIds,
  teamRoutes,
  waitingGroup,
  waitingItem,
  withTrait,
  workProduct,
} from "@/components/teams/test-fixtures";
import { TeamDashboard } from "./team-dashboard";

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [
  { path: api("/me"), body: me() },
  { path: api(`/companies/${ids.company}/routines`), body: { items: [] } },
  ...teamRoutes(extra),
];

const render = (extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch(routes(extra));
  return renderWithProviders(<TeamDashboard teamSlug="video-production" />, { company: company() });
};

describe("TeamDashboard", () => {
  it("counts work items in the three team tiles and says so", async () => {
    render();
    expect(await screen.findByRole("heading", { name: "Video Production" })).toBeInTheDocument();
    expect(screen.getByText("Published this week").parentElement).toHaveTextContent("1");
    expect(screen.getByText("Waiting on a person").parentElement).toHaveTextContent("1");
    expect(screen.getByText("Functions running").parentElement).toHaveTextContent("1 of 1");
    expect(screen.getByText(/This row counts work items/)).toBeInTheDocument();
  });

  /** A question an agent asked takes one of the four places, before the work items. */
  it("shows the question an agent asked first, and the work items fill the places left", async () => {
    const item = (id: string) => waitingItem({ case: deliverable({ id, status: "open", resolvedAt: null }) });
    render({
      groups: [
        waitingGroup({
          items: [item("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01"), item("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a02"), item("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a03"), item("019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a04")],
          questions: [
            {
              id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9f01",
              kind: "questions",
              title: "The channel registry is empty. 5 answers start the pipeline.",
              taskId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f61",
              taskIdentifier: "ACME-12",
              taskTitle: "Daily start",
              agentId: ids.cmo,
              agentName: "Producer",
              caseId: null,
              since: "2026-10-30T03:08:00.000Z",
            },
          ],
        }),
      ],
    });
    const question = await screen.findByTestId("waiting-question");
    expect(screen.getAllByTestId("waiting-card")).toHaveLength(3);
    expect(screen.getByText("Waiting on a person").parentElement).toHaveTextContent("5");
    // The question comes before every work item on the page.
    expect(question.compareDocumentPosition(screen.getAllByTestId("waiting-card")[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  /** The work product is in the same company and never counts as published. */
  it("counts a deliverable as published and leaves the work product out", async () => {
    render({ cases: [deliverable(), workProduct({ status: "resolved", resolvedAt: "2026-10-28T09:00:00.000Z" })] });
    expect((await screen.findByText("Published this week")).parentElement).toHaveTextContent("1");
  });

  it("gives each business function its own card, with its deliverable, its approver and its numbers", async () => {
    render();
    const card = await screen.findByTestId("function-card");
    expect(within(card).getByText("Generated Genius AI")).toBeInTheDocument();
    expect(await within(card).findByText("YouTube")).toBeInTheDocument();
    expect(within(card).getByText("Short video")).toBeInTheDocument();
    expect(within(card).getByText("Local Operator")).toBeInTheDocument();
    // Spec section 6.2 rule 1: no number, and the line says what would fill it.
    expect(within(card).getByText("Video views")).toBeInTheDocument();
    expect(await within(card).findAllByText("Never read. The team reads the YouTube Studio page to fill it.")).toHaveLength(2);
  });

  /**
   * Spec section 6.2 rule 3, and the mock: two functions that report the same number keep two tiles.
   *
   * Both functions here report impressions. The dashboard draws 14,820 and 6,240 on two cards. It never draws
   * 21,060, which is a figure neither LinkedIn profile reported.
   */
  it("gives two functions that report the same number two tiles, and never one sum", async () => {
    const second = businessFunction({ id: functionIds.sre, name: "DevRel", slug: "devrel" });
    const impressions = (functionId: string, kpiId: string, measureId: string, value: number) =>
      kpiReading({
        kpi: kpi({ id: kpiId, businessFunctionId: functionId, key: "impressions", name: "Impressions", measureId }),
        measureKey: "impressions",
        measureName: "Impressions",
        from: "LinkedIn analytics",
        reading: { value, readAt: "2026-10-28T11:45:00.000Z", source: "browser", verified: true, factCount: 1 },
      });
    render({
      functions: [businessFunction(), second],
      readings: {
        [functionIds.shorts]: [impressions(functionIds.shorts, kpiIds.views, measureIds.views, 14_820)],
        [functionIds.sre]: [impressions(functionIds.sre, kpiIds.watched, measureIds.watched, 6_240)],
      },
      measures: { [functionIds.shorts]: [], [functionIds.sre]: [] },
    });
    const cards = await screen.findAllByTestId("function-card");
    expect(cards).toHaveLength(2);
    await waitFor(() => expect(screen.getAllByText("Impressions")).toHaveLength(2));
    expect(screen.getByText("14,820")).toBeInTheDocument();
    expect(screen.getByText("6,240")).toBeInTheDocument();
    expect(screen.queryByText("21,060")).toBeNull();
  });

  it("shows what waits on the person, mixed across functions", async () => {
    render();
    const cards = await screen.findAllByTestId("waiting-card");
    expect(cards).toHaveLength(1);
    expect(within(cards[0]!).getByRole("link", { name: /Ford/ })).toHaveAttribute("href", `/c/acme/review/${deliverable().id}`);
    expect(within(cards[0]!).getByTestId("approval-chain")).toHaveTextContent("Reviewer signed off");
  });

  it("raises a cause bar while a function is paused, and links to it", async () => {
    render({ functions: [businessFunction({ status: "paused" })] });
    const bar = await screen.findByTestId("cause-bar");
    expect(bar).toHaveTextContent("1 function is not running");
    expect(within(bar).getByRole("link")).toHaveAttribute("href", "/c/acme/f/generated-genius-ai");
  });

  it("puts a platform chip on every published card", async () => {
    render();
    const card = await screen.findByTestId("deliverable-card");
    expect(await within(card).findByText("YouTube")).toBeInTheDocument();
  });

  /** Spec section 3: do not render a gallery for a team that was never going to fill one. */
  it("leaves the gallery out when no function declares a deliverable type", async () => {
    render({ functions: [sreFunction()], cases: [] });
    expect(await screen.findByText("Keep the site up")).toBeInTheDocument();
    expect(screen.queryByText("Published work")).toBeNull();
  });

  /** The same function and the same short video type. Only `reviewableOutput` takes the gallery away. */
  it("leaves the gallery out for a function that reviews no output, and keeps it for one that does", async () => {
    render({ functions: [withTrait(businessFunction(), "reviewableOutput", false)] });
    expect(await screen.findByTestId("function-card")).toBeInTheDocument();
    expect(screen.queryByText("Published work")).toBeNull();
    expect(screen.queryByTestId("deliverable-card")).toBeNull();
  });

  /** Decision 4: hundreds, all alike, are one row each. */
  it("lists what waits on the person as rows for a function with hundreds of alike work items", async () => {
    render({
      functions: [caseFunction()],
      cases: [invoice()],
      groups: [
        waitingGroup({
          businessFunctionId: functionIds.invoices,
          businessFunctionName: "Collect what we are owed",
          businessFunctionSlug: "collect-what-we-are-owed",
          teamId: teamIds.video,
          items: [waitingItem({ case: invoice(), chain: [] })],
        }),
      ],
    });
    const table = await screen.findByTestId("work-table");
    expect(within(table).getByText("Trellis Foods accounts payable")).toBeInTheDocument();
    expect(screen.queryByTestId("waiting-card")).toBeNull();
  });

  /**
   * P4.3 Task 3.2: the case function beside the video one, in one rail.
   *
   * One team, two functions, and every work item on this page comes from the one cases route. The video
   * function reviews its output, so the gallery is drawn and its deliverable is in it. The case function
   * reviews nothing and waits on somebody outside, so its row names the party and the video row names
   * nobody. No screen reads which solution either function came from.
   */
  it("draws the gallery for the video function and names who holds the case function's work, side by side", async () => {
    render({
      functions: [businessFunction(), caseFunction()],
      cases: [deliverable(), invoice()],
      groups: [
        waitingGroup(),
        waitingGroup({
          businessFunctionId: functionIds.invoices,
          businessFunctionName: "Collect what we are owed",
          businessFunctionSlug: "collect-what-we-are-owed",
          teamId: teamIds.video,
          items: [waitingItem({ case: invoice(), chain: [] })],
        }),
      ],
    });
    // One rail, two cards.
    expect(await screen.findAllByTestId("function-card")).toHaveLength(2);
    // The video function reviews its output, so the gallery holds its published deliverable.
    expect(screen.getByText("Published work")).toBeInTheDocument();
    expect(await screen.findByTestId("deliverable-card")).toBeInTheDocument();
    // One queue, two rows, and the waiting column answers per function.
    const rows = within(await screen.findByTestId("work-table")).getAllByTestId("work-row");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("Trellis Foods accounts payable")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Nobody named")).toBeInTheDocument();
  });
});
