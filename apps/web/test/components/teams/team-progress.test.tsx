import { fireEvent, screen, within } from "@testing-library/react";
import type { DashboardLayout, FunctionProgress, OverviewMeasure, ProgressMeasure } from "@hindsightai/shared";
import { agent, api, company, ids, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { layoutFixture, businessFunction, deliverableType, teamRoutes, functionIds, kpiIds, measureIds, solution } from "@/components/teams/test-fixtures";
import { TeamProgress } from "../../../src/components/teams/team-progress";
import { workProductItem } from "@/components/work-products/test-fixtures";
import { FunctionDashboardWidgets } from "@/components/teams/function-dashboard-widgets";
import { aGoal } from "@/components/teams/outcome-fixtures";

const days = ["2026-10-17", "2026-10-18", "2026-10-19", "2026-10-20"];

const series = (overrides: Partial<ProgressMeasure> & Pick<ProgressMeasure, "measureId" | "key" | "name">, values: Array<number | null>): ProgressMeasure => ({
  unit: "count",
  from: "YouTube Studio",
  points: days.map((day, index) => ({ day, value: values[index] ?? null, readings: values[index] === null || values[index] === undefined ? 0 : 1 })),
  lastReadAt: "2026-10-20T16:45:00.000Z",
  choices: null,
  target: null,
  targetBy: null,
  baseline: null,
  baselineAt: null,
  ...overrides,
});

const progress = (overrides: Partial<FunctionProgress> = {}): FunctionProgress => ({
  businessFunctionId: functionIds.shorts,
  from: days[0]!,
  to: days.at(-1)!,
  choice: null,
  measures: [
    series({ measureId: measureIds.views, key: "video-views", name: "Video views" }, [1_200, 3_400, 52_600, 9_000]),
    series({ measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement" }, [12, null, 30, 41]),
  ],
  changes: [
    { at: "2026-10-18T09:00:00.000Z", kind: "plan", title: null, revisionNumber: 2, agent: null, reason: "The Ford video got the most views.", author: { kind: "agent", id: ids.cmo } },
    { at: "2026-10-19T15:00:00.000Z", kind: "rule_added", title: "Ask me before a video goes out.", revisionNumber: null, agent: null, reason: null, author: { kind: "user", id: ids.operator } },
  ],
  northStar: null,
  goals: [],
  hypotheses: [],
  nextStartsAt: null,
  ...overrides,
});

function renderProgress(body: FunctionProgress = progress()) {
  mockFetch([
    { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body },
    { path: api("/me"), body: me() },
    { path: api(`/companies/${ids.company}/agents`), body: { items: [agent()] } },
  ]);
  renderWithProviders(<TeamProgress functions={[businessFunction()]} />, { company: company() });
}

/** The main measure as the organization overview answers it: the views of the video function. */
const mainViews = (overrides: Partial<OverviewMeasure> = {}): OverviewMeasure => ({
  id: measureIds.views,
  businessFunctionId: functionIds.shorts,
  businessFunctionName: "YouTube Shorts",
  name: "Video views",
  unit: "count",
  latest: { value: 9_000, readAt: "2026-10-20T16:45:00.000Z" },
  previous: { value: 52_600, readAt: "2026-10-19T16:45:00.000Z" },
  trend: [],
  ...overrides,
});

const figure = () => screen.getByTestId("measure-figure");
const tab = (name: RegExp) => screen.getByRole("tab", { name });

describe("TeamProgress", () => {
  it("separates the channel trend from published videos and loads each video's own readings on demand", async () => {
    const work = workProductItem({ title: "Vending machine", sentOutAt: "2026-10-17T12:00:00Z" });
    const daily = series({ key: "channel-daily-views", measureId: measureIds.views, name: "Channel daily views" }, [180, 250, null, 220]);
    const metric: NonNullable<ProgressMeasure["metric"]> = {
      kpiId: kpiIds.views, question: "How many views?", subject: "work_product", calculation: "latest", timezone: "UTC", currency: null,
      period: { from: days[0]!, to: days[3]! }, headline: null, coverage: { observed: 0, due: 0, missed: 0, unattributed: 0 }, status: "no_reading", reason: null,
    };
    const views = series({ key: "video-views", measureId: measureIds.engaged, name: "Video views", metric }, []);
    const path = api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`);
    const scoped = path + "?workProductId=" + work.id;
    const calls = mockFetch([
      { path: /work-products\?/, body: {items:[work]} },
      { path, body: progress({ measures: [daily, views] }) },
      { path: scoped, body: progress({ measures: [{ ...views, metric: { ...metric, headline: { day: days[3]!, value: 3098 } } }] }) },
    ]);
    renderWithProviders(<FunctionDashboardWidgets fn={businessFunction({solutionKey:"custom-support"})} layout={layoutFixture(true)} teamSlug="custom-support" />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Daily views" })).toBeVisible();
    expect(screen.getByText(/Down 30 since 18 Oct/)).toBeVisible();
    expect(calls.some(call => call.url.includes("workProductId="))).toBe(false);
    fireEvent.mouseDown(tab(/Published videos/), { button: 0 });
    expect(await screen.findByText("3,098")).toBeVisible();
    expect(screen.getByRole("rowheader", { name: "Vending machine" })).toBeVisible();
  });

  it("only omits unread legacy publication counts in supporting readings configured to do so", async () => {
    const layout = layoutFixture(true);
    const supporting = layout.definition.widgets.find(w => w.kind === "latest");
    if (!supporting || supporting.kind !== "latest") throw new Error("Fixture needs a supporting reading");
    supporting.omitUnreadPublishedCount = true;
    layout.definition.widgets.push({...supporting,id:"chosen",title:"All publications",omitUnreadPublishedCount:false});
    layout.definition.sections.push({id:"chosen",kind:"widgets",widgetIds:["chosen"]});
    const body = progress({measures:[series({key:"daily",name:"Daily views",measureId:measureIds.views},[1,2,3,4]),
      series({key:"legacy",name:"Publications",measureId:measureIds.watched,countsAllPublished:true},[])]});
    mockFetch([{path:api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`),body},
      {path:/work-products\?/,body:{items:[]}}]);
    renderWithProviders(<FunctionDashboardWidgets fn={businessFunction()} layout={layout} teamSlug="support" />, {company:company()});
    expect(await screen.findByText("All publications")).toBeVisible();
    expect(screen.queryByText("Subscribers")).toBeNull();
  });

  it("fits short histories in the shortest offered range and respects a later explicit selection", async () => {
    const layout = layoutFixture();
    layout.revision = 0;
    layout.definition.widgets = [{id:"volume",kind:"trend",title:"Received",chart:"line",periodDays:30,periodOptions:[30,7],
      series:[{kind:"measure",id:measureIds.views}]}];
    layout.definition.sections = [{id:"dashboard",kind:"widgets",widgetIds:["volume"]}];
    const measure = series({measureId:measureIds.views,key:"received",name:"Received"},[0,2,null,1]);
    mockFetch([{path:api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`),body:progress({measures:[measure]})}]);
    renderWithProviders(<FunctionDashboardWidgets fn={businessFunction()} layout={layout} teamSlug="operations" />, {company:company()});
    const select = await screen.findByLabelText("Chart period");
    expect(select).toHaveValue("7");
    fireEvent.change(select,{target:{value:"30"}});
    expect(select).toHaveValue("30");
  });

  it.each([null, 0, 14])("keeps a sparse default series compact without losing a reading of %s", async value => {
    const layout = layoutFixture();
    layout.revision = 0;
    layout.definition.widgets = [{id:"elapsed",kind:"trend",title:"Elapsed minutes", chart:"line",periodDays:30,periodOptions:[7,30],
      series:[{kind:"measure",id:measureIds.views}]}];
    layout.definition.sections = [{id:"dashboard",kind:"widgets",widgetIds:["elapsed"]}];
    const measure = series({measureId:measureIds.views,key:"elapsed",name:"Elapsed minutes"},[null,null,null,value]);
    mockFetch([{path:api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`),body:progress({measures:[measure]})}]);
    renderWithProviders(<FunctionDashboardWidgets fn={businessFunction()} layout={layout} teamSlug="operations" />, {company:company()});
    expect(await screen.findByText("Elapsed minutes")).toBeVisible();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByText("View daily readings")).toBeNull();
    expect(screen.getByText(value == null ? "No reading yet" : String(value))).toBeVisible();
  });

  it.each(["line","bar"] as const)("renders an edited multi-series %s with a shared calendar and a table distinguishing zero from missing", async chart => {
    const layout: DashboardLayout = layoutFixture();
    layout.definition.widgets = [{id:"volume",kind:"trend",title:"Intake and resolutions", chart, periodDays:7,periodOptions:[7,30],
      series:[{kind:"measure",id:measureIds.views},{kind:"measure",id:measureIds.engaged}]}];
    layout.definition.sections = [{id:"operations",kind:"widgets",widgetIds:["volume"]}];
    const measures = [
      series({measureId:measureIds.views,key:"received",name:"Received"},[0,1,null,4]),
      series({measureId:measureIds.engaged,key:"resolved",name:"Resolved",target:3},[1,1,2,3]),
    ];
    mockFetch([{path:api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`),body:progress({measures})}]);
    renderWithProviders(<FunctionDashboardWidgets fn={businessFunction({solutionKey:""})} layout={layout} teamSlug="support" />, {company:company()});
    expect(await screen.findByRole("heading", {name:"Intake and resolutions"})).toBeVisible();
    fireEvent.click(screen.getByText("View daily readings"));
    const table = screen.getByRole("table");
    expect(within(table).getByRole("columnheader",{name:"Received"})).toBeVisible();
    expect(within(table).getByRole("cell",{name:"0"})).toBeVisible();
    expect(within(table).getByRole("cell",{name:"No reading yet"})).toBeVisible();
    expect(screen.getByLabelText("Chart period")).toHaveValue("7");
  });

  it("requests the display window of a shorter-period KPI and excludes a headline predating the selected days", async () => {
    const layout = layoutFixture();
    layout.definition.widgets = [{kind:"trend",id:"cash",title:"Cash received",series:[{kind:"kpi",id:kpiIds.views}],chart:"bar",periodDays:30,periodOptions:[7,30]}];
    layout.definition.sections = [{kind:"widgets",id:"analytics",widgetIds:["cash"]}];
    const day = (n:number) => `2026-11-${String(n).padStart(2,"0")}`;
    const points = Array.from({length:30},(_, i) => ({day:day(i+1),value:i===0 ? 900 : null,readings:i===0 ? 1 : 0}));
    const metric: NonNullable<ProgressMeasure["metric"]> = {kpiId:kpiIds.views,question:"Cash received?",subject:"function",calculation:"period_sum",timezone:"UTC",currency:"EUR",
      period:{from:day(24),to:day(30)},headline:{day:day(1),value:900},coverage:{observed:1,due:0,missed:0,unattributed:0},status:"observed",reason:null};
    const cash = series({measureId:measureIds.views,key:"cash",name:"Cash received",unit:"money_cents",metric},[]);
    const base = api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`);
    const report = progress({from:day(1),to:day(30),measures:[{...cash,points:points.slice(-7)}]});
    const expanded = base+`?from=${day(1)}&to=${day(30)}`;
    const calls = mockFetch([{path:base,body:report},{path:expanded,body:{...report,measures:[{...cash,points,metric:{...metric,period:{from:day(1),to:day(30)}}}]}}]);
    renderWithProviders(<FunctionDashboardWidgets fn={businessFunction()} layout={layout} teamSlug="finance" />, {company:company()});
    const headline = await screen.findByText("€9.00",{selector:"p"});
    expect(calls.some(call => call.url===expanded)).toBe(true);
    fireEvent.change(screen.getByLabelText("Chart period"),{target:{value:"7"}});
    expect(headline).toHaveTextContent("—");
  });

  it.each(["table","cards"] as const)("pages open cases in %s at the source while a retired metric leaves their links usable", async view => {
    const type = deliverableType({label:"Incident",isDeliverable:false,fields:[{name:"severity",label:"Severity",kind:"text",required:false,identity:false,choice:false}]});
    const fn = businessFunction({solutionKey:"",deliverableTypes:[type]});
    const layout = layoutFixture();
    layout.definition.widgets = [{kind:"trend",title:"Response time",id:"time",series:[{kind:"measure",id:measureIds.views}],chart:"line",periodDays:30,periodOptions:[30]},
      {kind:"inventory",title:"Open cases",id:"cases",typeId:type.id,filter:"open",view,pageSize:2,columns:[{kind:"field",key:"severity"}]}];
    layout.definition.sections=[{id:"data",kind:"widgets",widgetIds:["time","cases"]}];
    layout.issues=[{widgetId:"time",message:"Replace the retired response time measure."}];
    const cases = ["One","Two","Three"].map((name,i) => workProductItem({id:`019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a0${i}`,title:name,fields:{severity:"High"}}));
    const calls = mockFetch([{path:api(`/companies/${ids.company}/business-functions/${fn.id}/progress`),status:500,body:{error:{message:"Measurement failed",code:"internal",requestId:"r"}}},...teamRoutes({functions:[fn],workProducts:cases})]);
    renderWithProviders(<FunctionDashboardWidgets fn={fn} layout={layout} teamSlug="support" />, {company:company()});
    expect(await screen.findByRole("link",{name:"One"})).toBeVisible();
    expect(screen.getAllByText("Severity")[0]).toBeVisible();
    if (view === "cards") expect(within(screen.getByTestId("team-deliverables")).getByRole("link", { name: "View all" })).toHaveAttribute("href",`/c/acme/teams/support/work?function=${fn.id}&type=${type.id}`);
    expect(screen.getByText("Replace the retired response time measure.")).toBeVisible();
    fireEvent.click(screen.getByRole("button",{name:"Next"}));
    expect(await screen.findByRole("link",{name:"Three"})).toHaveAttribute("href",`/c/acme/work/${cases[2]!.id}`);
    const query = calls.find(call => call.url.includes("offset=2"))!;
    const params = new URL(query.url,"http://localhost").searchParams;
    expect(Object.fromEntries(params)).toMatchObject({functionId:fn.id,typeId:type.id,open:"true",limit:"3",offset:"2"});
  });

  it("uses the server's metric headline and keeps work-product readings separate from channel readings", async () => {
    const work = workProductItem({ title: "Vending machine" });
    const metric: NonNullable<ProgressMeasure["metric"]> = {
      kpiId: kpiIds.views, question: "How many views has this video accumulated?", subject: "work_product", calculation: "latest",
      timezone: "UTC", currency: null, period: { from: days[0]!, to: days[3]! }, headline: null,
      coverage: { observed: 0, due: 0, missed: 0, unattributed: 0 }, status: "no_reading", reason: "Choose a video.",
    };
    const empty = series({ measureId: measureIds.views, key: "video-views", name: "Video views", metric }, []);
    const specific = series({ measureId: empty.measureId, key: empty.key, name: empty.name, metric: { ...metric, coverage: { ...metric.coverage, observed: 2 }, status: "observed", reason: null, headline: { day: days[1]!, value: 3098 } } }, [2100, 3098]);
    const path = api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`);
    mockFetch([
      { path, body: progress({ measures: [empty] }) },
      { path: `${path}?workProductId=${work.id}&metricKey=video-views`, body: progress({ measures: [specific] }) },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction()]} main={mainViews()} workProducts={[work]} />, { company: company() });
    expect(await screen.findByTestId("no-chart")).toHaveTextContent("Choose a video.");
    expect(tab(/Video views/)).not.toHaveTextContent("9,000");
    fireEvent.change(screen.getByRole("combobox", { name: "Work product" }), { target: { value: work.id } });
    expect(await screen.findByTestId("progress-chart")).toHaveAccessibleName(/Video views/);
    expect(screen.getByRole("tabpanel")).toHaveTextContent("3,098");
  });

  it("filters pipeline by campaign and currency, and shows a failed check beside the last reading", async () => {
    const metric: NonNullable<ProgressMeasure["metric"]> = {
      kpiId: kpiIds.views, question: "How much qualified pipeline was credited?", subject: "function", calculation: "period_sum",
      timezone: "UTC", currency: null, availableCurrencies: ["EUR", "USD"], availableCampaigns: ["Spring"],
      period: { from: days[0]!, to: days[3]! }, headline: null, coverage: { observed: 0, due: 0, missed: 0, unattributed: 0 },
      status: "no_reading", reason: "Choose a currency.",
    };
    const empty = series({ measureId: measureIds.views, key: "pipeline", name: "Qualified pipeline", unit: "money_cents", metric }, []);
    const specific = { ...empty, points: days.map(day => ({ day, value: 400000, readings: 1 })),
      metric: { ...metric, currency: "EUR", status: "source_unavailable" as const, reason: "CRM connection expired.", headline: { day: days[1]!, value: 400000 } } };
    const path = api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`);
    mockFetch([
      { path, body: progress({ measures: [empty] }) },
      { path: `${path}?metricKey=pipeline&currency=EUR`, body: progress({ measures: [empty] }) },
      { path: `${path}?metricKey=pipeline&currency=EUR&campaign=Spring`, body: progress({ measures: [specific] }) },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction()]} />, { company: company() });
    fireEvent.change(await screen.findByRole("combobox", { name: "Currency" }), { target: { value: "EUR" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Campaign" }), { target: { value: "Spring" } });
    expect(await screen.findByText("CRM connection expired.")).toBeVisible();
    expect(screen.getByRole("tabpanel")).toHaveTextContent("€4,000.00");
  });

  it("breaks the chart line across a date without a reading", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "traffic", name: "Daily traffic" }, [8, null, 0, 3])] }));
    const chart = await screen.findByTestId("progress-chart");
    expect(chart.querySelectorAll("polyline")).toHaveLength(1);
    expect(chart.querySelector("polyline")?.getAttribute("points")?.split(" ")).toHaveLength(2);
    expect(within(chart).getAllByTestId("chart-dot")).toHaveLength(3);
  });

  /**
   * The verdict compares the latest reading with the first reading on the chart. A rise on the last day of a fall
   * is not Better. The change since the reading before is a quiet line over the chart.
   */
  it("judges the main measure over the period on the chart, and says the change since the last reading quietly", async () => {
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress() },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction()]} main={mainViews({ latest: { value: 900, readAt: "2026-10-20T16:45:00.000Z" }, previous: { value: 800, readAt: "2026-10-19T16:45:00.000Z" } })} />, { company: company() });
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-views");
    expect(screen.getByRole("heading", { name: "Is this team getting better?" })).toBeInTheDocument();
    const views = tab(/Video views/);
    expect(views).toHaveAttribute("aria-selected", "true");
    expect(views).toHaveTextContent("900");
    expect(views).toHaveTextContent("Down 300 since 17 Oct");
    expect(within(views).getByText("Worse")).toHaveClass("text-danger-text");
    expect(figure()).toHaveTextContent("Up 100 since the last reading");
    expect(within(figure()).getByTestId("since-last")).not.toHaveClass("text-success-text");
    expect(screen.getByTestId("progress-chart")).toHaveAccessibleName(/^Video views per day/);
    expect(screen.getByText("Show the numbers")).toBeInTheDocument();
  });

  /** Every measure is a tab, the shown one too, in a fixed order. The pressed tab is selected and has the focus. */
  it("draws one tab per measure, marks the shown one selected, and keeps the order when another is pressed", async () => {
    renderProgress();
    await screen.findByTestId("progress-chart");
    const names = () => screen.getAllByRole("tab").map((element) => element.dataset.measure);
    expect(screen.getByRole("tablist", { name: "Measures" })).toBeInTheDocument();
    expect(names()).toEqual(["video-views", "video-engagement"]);
    expect(tab(/Video views/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/Video engagement/)).toHaveAttribute("aria-selected", "false");
    expect(tab(/Video engagement/)).toHaveTextContent("41BetterUp 29 since 17 Oct");
    fireEvent.click(tab(/Video engagement/));
    expect(screen.getByTestId("progress-chart")).toHaveAttribute("data-measure", "video-engagement");
    expect(tab(/Video engagement/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/Video views/)).toHaveAttribute("aria-selected", "false");
    expect(names()).toEqual(["video-views", "video-engagement"]);
    expect(figure()).toHaveTextContent("Up 11 since the last reading");
    // The arrow keys move between the tabs, and the focus goes with the selection.
    fireEvent.keyDown(tab(/Video engagement/), { key: "ArrowLeft" });
    expect(tab(/Video views/)).toHaveAttribute("aria-selected", "true");
    expect(tab(/Video views/)).toHaveFocus();
  });

  /** The lead set a target. The line names the target, its day and the start value. */
  it("says the target and the day over the chart", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "video-views", name: "Video views", target: 1_000, targetBy: "2027-02-01", baseline: 631, baselineAt: "2026-11-07" }, [1_200, 3_400, 52_600, 9_000])] }));
    await screen.findByTestId("progress-chart");
    expect(within(figure()).getByTestId("target-line")).toHaveTextContent("Target 1,000 by 1 Feb 2027, from 631 on 7 Nov");
  });

  it("says the target alone when the lead set no day", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "video-views", name: "Video views", target: 1_000 }, [1_200, 3_400, 52_600, 9_000])] }));
    await screen.findByTestId("progress-chart");
    expect(within(figure()).getByTestId("target-line")).toHaveTextContent(/^Target 1,000$/);
  });

  it("says the target and the day when no start value is kept", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "video-views", name: "Video views", target: 1_000, targetBy: "2027-02-01" }, [1_200, 3_400, 52_600, 9_000])] }));
    await screen.findByTestId("progress-chart");
    expect(within(figure()).getByTestId("target-line")).toHaveTextContent(/^Target 1,000 by 1 Feb 2027$/);
  });

  /** No target is set. The panel says so and offers no link to a page that cannot set one. */
  it("says No target set when the lead set none", async () => {
    renderProgress();
    await screen.findByTestId("progress-chart");
    const line = within(figure()).getByTestId("target-line");
    expect(line).toHaveTextContent("No target set");
    expect(within(line).queryByRole("link")).toBeNull();
  });

  /** A position in search gets better as it falls. A fall over the period is Better, and the chart turns its axis over. */
  it("calls a fall Better on a measure where lower is better, and puts lower values at the top", async () => {
    const reports = [{ name: "Video engagement", does: "", source: "count" as const, from: "video rows", origin: null, readAt: null, unit: "count" as const, better: "lower" as const }];
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress({ measures: [series({ measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement" }, [41, null, 30, 12])] }) },
      { path: api("/solutions/run-a-youtube-channel"), body: solution({ reports }) },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction()]} />, { company: company() });
    expect(await screen.findByTestId("lower-is-better")).toHaveTextContent("Lower is better");
    expect(within(tab(/Video engagement/)).getByText("Better")).toHaveClass("text-success-text");
    expect(tab(/Video engagement/)).toHaveTextContent("Down 29 since 17 Oct");
    const chart = screen.getByTestId("progress-chart");
    expect(chart).toHaveAttribute("data-axis", "inverted");
    // The smallest tick sits at the top of the plot.
    const ticks = within(chart).getAllByText(/^\d+$/).filter((element) => element.getAttribute("text-anchor") === "end");
    const y = (element: Element) => Number(element.getAttribute("y"));
    expect(y(ticks[0]!)).toBeLessThan(y(ticks.at(-1)!));
    expect(Number(ticks[0]!.textContent)).toBeLessThan(Number(ticks.at(-1)!.textContent));
  });

  it("opens on the first measure that has readings when no main measure is named, and keeps the card height for a measure with no chart", async () => {
    renderProgress(
      progress({
        measures: [
          series({ measureId: measureIds.views, key: "video-views", name: "Video views", lastReadAt: null }, [null, null, null, null]),
          series({ measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement" }, [12, null, 30, 41]),
        ],
      }),
    );
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-engagement");
    expect(tab(/Video views/)).toHaveTextContent("No reading yet");
    fireEvent.click(tab(/Video views/));
    expect(screen.queryByTestId("progress-chart")).toBeNull();
    expect(screen.getByTestId("no-chart")).toHaveTextContent("No readings yet. The chart starts at the second reading.");
    expect(screen.getByTestId("no-chart").style.height).toBe("210px");
  });

  /** One value is in the tab. A chart of one point says nothing more. */
  it("draws no chart for one reading, and names the day of the first reading", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "delivered", name: "Delivered battlecards" }, [null, null, null, 3])] }));
    expect(await screen.findByRole("tab", { name: /Delivered battlecards/ })).toHaveTextContent("Delivered battlecards3First reading, 20 Oct");
    expect(screen.queryByTestId("progress-chart")).toBeNull();
    expect(screen.getByTestId("no-chart")).toHaveTextContent("One reading so far.");
  });

  it("explains where the previous readings live after the definition changes", async () => {
    renderProgress(progress({ measures: [series({
      measureId: measureIds.views, key: "accepted-opportunities", name: "Accepted opportunities",
      seriesChange: { version: 2, previousName: "Marketing qualified leads", effectiveFrom: "2026-10-19T14:00:00.000Z" },
    }, [null, null, 12, 16])] }));
    expect(await screen.findByText("Definition changed on Oct 19, 2026. Earlier readings are available under Marketing qualified leads.")).toBeInTheDocument();
  });

  it("says No measure yet when no function reports a number", async () => {
    renderProgress(progress({ measures: [] }));
    expect(await screen.findByText("No measure yet")).toBeInTheDocument();
    expect(screen.queryByTestId("measure-figure")).toBeNull();
  });

  /** The work block shows the published work. A count of published work that nothing read would only repeat it. */
  it("leaves out a count of published work that nothing has read", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "articles-published", countsAllPublished: true, name: "Articles published" }, [null, null, null, null]), series({ measureId: measureIds.engaged, key: "video-engagement", name: "Video engagement" }, [12, null, 30, 41])] }));
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-engagement");
    expect(screen.queryByRole("tab", { name: /Articles published/ })).toBeNull();
  });

  /** The plot ends at the last reading. A line says so when that reading is older than two days. */
  it("ends the plot at the last reading, and says when no reading came since", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "video-views", name: "Video views" }, [10, 20, null, null])] }));
    const chart = await screen.findByTestId("progress-chart");
    expect(chart).toHaveAccessibleName(/Oct 17, 2026 to Oct 18, 2026$/);
    expect(screen.queryByTestId("stale-reading")).toBeNull();
  });

  it("says No reading since the last day read when that day is more than two days before the end of the window", async () => {
    const points = ["2026-10-17", "2026-10-18", "2026-10-19", "2026-10-20", "2026-10-21"].map((day, index) => ({ day, value: index < 2 ? 10 + index : null, readings: index < 2 ? 1 : 0 }));
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "video-views", name: "Video views", points }, [])] }));
    expect(await screen.findByTestId("stale-reading")).toHaveTextContent("No reading since 18 Oct");
  });

  /** Task 9: the changes are internal records. The dashboard chart draws no marker for them. */
  it("draws no change markers and no list of changes", async () => {
    renderProgress();
    const chart = await screen.findByTestId("progress-chart");
    expect(screen.queryAllByTestId("progress-marker")).toHaveLength(0);
    expect(chart).not.toHaveAccessibleName(/change/);
    expect(screen.queryByText(/changed the plan/)).toBeNull();
    expect(screen.queryByText(/added a rule/)).toBeNull();
  });

  /** Task 9: the x axis starts at the first reading, not at the start of the window. */
  it("starts the x axis at the first reading", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "video-views", name: "Video views" }, [null, 3_400, null, 9_000])] }));
    const chart = await screen.findByTestId("progress-chart");
    expect(within(chart).getByText("18 Oct")).toBeInTheDocument();
    expect(within(chart).queryByText("17 Oct")).toBeNull();
    expect(chart).toHaveAccessibleName(/Oct 18, 2026 to Oct 20, 2026$/);
  });

  it("starts the y axis below zero when a value is negative", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "net-subscribers", name: "Net subscribers" }, [30, -20, 10, 40])] }));
    const chart = await screen.findByTestId("progress-chart");
    expect(within(chart).getByText("-20")).toBeInTheDocument();
    expect(within(chart).getByText("0")).toBeInTheDocument();
  });

  /** The axis fits the values. 594 to 827 on an axis from 0 to 1,500 drew a flat line. */
  it("fits the y axis to the values with a margin, and does not start it at zero", async () => {
    renderProgress(progress({ measures: [series({ measureId: measureIds.views, key: "clicks", name: "Clicks" }, [827, 761, 594, 610])] }));
    const chart = await screen.findByTestId("progress-chart");
    expect(within(chart).getByText("500")).toBeInTheDocument();
    expect(within(chart).getByText("900")).toBeInTheDocument();
    expect(within(chart).queryByText("0")).toBeNull();
    expect(tab(/Clicks/)).toHaveTextContent("610WorseDown 217 since 17 Oct");
  });

  /** With two functions, every measure of both is in the row, and each names its function. */
  /** With two functions, a selector shows one function's measures at a time, and no name carries its function. */
  it("shows one function at a time, picked with a selector", async () => {
    const other = businessFunction({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f99", name: "LinkedIn posts", slug: "linkedin-posts" });
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: progress() },
      { path: api(`/companies/${ids.company}/business-functions/${other.id}/progress`), body: progress({ businessFunctionId: other.id, measures: [series({ measureId: measureIds.watched, key: "impressions", name: "Impressions", from: "LinkedIn" }, [10, 20, 30, 40])] }) },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction(), other]} />, { company: company() });
    expect(await screen.findByTestId("progress-chart")).toHaveAttribute("data-measure", "video-views");
    expect(tab(/^Video views/)).not.toHaveTextContent(businessFunction().name);
    expect(screen.queryByRole("tab", { name: /Impressions/ })).toBeNull();
    const picker = screen.getByRole("tablist", { name: "Business function" });
    fireEvent.mouseDown(within(picker).getByRole("tab", { name: "LinkedIn posts" }));
    expect(await screen.findByRole("tab", { name: /^Impressions/ })).toBeInTheDocument();
    expect(screen.getByTestId("progress-chart")).toHaveAttribute("data-measure", "impressions");
    expect(screen.queryByRole("tab", { name: /^Video views/ })).toBeNull();
  });
});

/** 2026-11-19: on the dashboard of a team that makes videos, the goal is a line on the chart, not a tile of text. */
describe("TeamProgress with goal lines", () => {
  const withGoal = () => progress({ goals: [aGoal({ measureKey: "video-views", target: 60_000, endOn: "2027-01-31", status: "active" })] });
  const show = (goalLines: boolean) => {
    mockFetch([
      { path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body: withGoal() },
      { path: api("/me"), body: me() },
    ]);
    renderWithProviders(<TeamProgress functions={[businessFunction()]} goalLines={goalLines} />, { company: company() });
  };

  it("draws the active goal of the measure as a line, and names it over the chart", async () => {
    show(true);
    const chart = await screen.findByTestId("progress-chart");
    expect(within(chart).getByTestId("goal-line")).toHaveTextContent("Goal 60,000 by 31 Jan 2027");
    expect(within(figure()).getByTestId("target-line")).toHaveTextContent("Goal 60,000 by 31 Jan 2027");
  });

  it("draws no goal line where the caller does not ask for one", async () => {
    show(false);
    const chart = await screen.findByTestId("progress-chart");
    expect(within(chart).queryByTestId("goal-line")).toBeNull();
  });
});

it.each([[0,null,true,0],[1,null,false,0],[0,"2026-10-20T16:45:00.000Z",false,0],[0,"2026-10-20T16:45:00.000Z",true,1],[0,"2026-10-20T16:45:00.000Z",false,2]] as const)(
  "compacts only untouched default publication trends (revision %s, last reading %s)", async (revision,lastReadAt,compact,days) => {
    const layout = layoutFixture();
    layout.revision = revision;
    layout.definition.widgets = [{id:"volume",kind:"trend",title:"Reports published",chart:"line",periodDays:30,periodOptions:[7,30],
      series:[{kind:"measure",id:measureIds.views}]}];
    layout.definition.sections = [{id:"reports",kind:"widgets",widgetIds:["volume"]}];
    const measure = series({measureId:measureIds.views,key:"published",name:"Reports published",countsAllPublished:true,lastReadAt},[0,0,0,0]);
    measure.points.forEach((point, i) => { point.readings = i >= measure.points.length - days ? 1 : 0; point.value = point.readings; });
    mockFetch([{path:api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`),body:progress({measures:[measure]})}]);
    renderWithProviders(<FunctionDashboardWidgets fn={businessFunction()} layout={layout} teamSlug="finance" />, {company:company()});
    await screen.findByText("Reports published");
    if (compact) {
      expect(screen.getByText(days ? "1" : "0")).toBeVisible();
      expect(screen.queryByLabelText("Chart period")).toBeNull();
    } else expect(screen.getByLabelText("Chart period")).toBeVisible();
  },
);

it("shows actual supporting readings while an unedited dashboard awaits its primary result", async () => {
  const layout = layoutFixture(true);
  layout.revision = 0;
  layout.definition = {
    width: "reading", showStrategy: true, sections: [{ kind: "widgets", id: "home", widgetIds: ["primary"] }],
    widgets: [{ kind: "trend", id: "primary", title: "Renewals", series: [{ kind: "measure", id: measureIds.views }], chart: "line", periodDays: 30, periodOptions: [7, 30] }],
  };
  const body = progress({ measures: [
    series({ key: "renewals", name: "Renewals", measureId: measureIds.views }, []),
    series({ key: "eligible", name: "Eligible accounts", measureId: measureIds.engaged }, [0]),
    series({ key: "closed", name: "Missing data", measureId: measureIds.watched }, []),
  ] });
  mockFetch([{ path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body }]);
  renderWithProviders(<FunctionDashboardWidgets fn={businessFunction()} layout={layout} teamSlug="test" />, { company: company() });
  expect(await screen.findByText("Eligible accounts")).toBeVisible();
  expect(screen.getByText("0")).toBeVisible();
  expect(screen.getByText("No reading yet")).toBeVisible();
  expect(screen.queryByText("Missing data")).toBeNull();
});

it.each(["UTC", "Pacific/Auckland"])("keeps the reporting day labelled with its source zone %s on compact readings", async timezone => {
  const layout = layoutFixture(true);
  layout.revision = 0;
  layout.definition = {
    width: "reading", showStrategy: true, sections: [{ kind: "widgets", id: "home", widgetIds: ["primary"] }],
    widgets: [{ kind: "trend", id: "primary", title: "Shipments", series: [{ kind: "kpi", id: kpiIds.views }], chart: "line", periodDays: 30, periodOptions: [7, 30] }],
  };
  const metric: NonNullable<ProgressMeasure["metric"]> = {
    kpiId: kpiIds.views, question: "How many shipped?", subject: "function", calculation: "latest",
    timezone, currency: null, period: { from: "2026-09-21", to: days[3]! }, headline: { day: days[0]!, value: 0 },
    coverage: { observed: 1, due: 1, missed: 0, unattributed: 0 }, status: "observed", reason: null,
  };
  const body = progress({ measures: [series({ key: "shipped", name: "Shipments", measureId: measureIds.views, metric }, [0])] });
  mockFetch([{ path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body }]);
  renderWithProviders(<FunctionDashboardWidgets fn={businessFunction()} layout={layout} teamSlug="test" />, { company: company() });
  expect(await screen.findByText("Shipments")).toBeVisible();
  expect(screen.getByText(new RegExp(timezone))).toBeVisible();
  expect(screen.getByText("0")).toBeVisible();
});

it("keeps an unmeasured result distinct from zero while the team is working", async () => {
  const layout = layoutFixture(true);
  layout.revision = 0;
  layout.definition = {
    width: "reading", showStrategy: true, sections: [{ kind: "widgets", id: "home", widgetIds: ["main"] }],
    widgets: [{ kind: "trend", id: "main", title: "Parcels returned", series: [{ kind: "measure", id: measureIds.views }], chart: "line", periodDays: 30, periodOptions: [7,30] }],
  };
  const body = progress({measures: [series({measureId: measureIds.views, name: "Parcels returned", key: "returns", lastReadAt: null}, [])]});
  mockFetch([{ path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body }]);
  renderWithProviders(<FunctionDashboardWidgets fn={businessFunction()} layout={layout} teamSlug="test" teamWorking />, {company:company()});
  expect(await screen.findByText("Parcels returned")).toBeVisible();
  expect(screen.getByText("Awaiting the first reading")).toBeVisible();
  expect(screen.queryByText("0")).toBeNull();
});

it("retains observed supporting readings when the first primary reading arrives", async () => {
  const layout = layoutFixture(true);
  layout.revision = 0;
  layout.definition = {
    width: "reading", showStrategy: true, sections: [{ kind: "widgets", id: "home", widgetIds: ["primary"] }],
    widgets: [{ kind: "trend", id: "primary", title: "Renewals", series: [{ kind: "measure", id: measureIds.views }], chart: "line", periodDays: 30, periodOptions: [7, 30] }],
  };
  const body = progress({ measures: [
    series({ key: "renewals", name: "Renewals", measureId: measureIds.views }, [9]),
    series({ key: "eligible", name: "Eligible accounts", measureId: measureIds.engaged }, [0]),
    series({ key: "closed", name: "Missing data", measureId: measureIds.watched }, []),
  ] });
  mockFetch([{ path: api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`), body }]);
  renderWithProviders(<FunctionDashboardWidgets fn={businessFunction()} layout={layout} teamSlug="test" />, { company: company() });
  expect(await screen.findByText("Eligible accounts")).toBeVisible();
  expect(screen.getByText("0")).toBeVisible();
  expect(screen.getByText("9")).toBeVisible();
  expect(screen.getByRole("heading", {name: "Renewals"})).toBeVisible();
  expect(document.querySelectorAll("time")).toHaveLength(1);
  expect(screen.queryByText("Missing data")).toBeNull();
});

it("compares sparse observations by their actual dates and keeps only matching series", async () => {
  const layout = layoutFixture(true);
  layout.revision = 0;
  layout.definition = {
    width: "reading", showStrategy: true, sections: [{ kind: "widgets", id: "home", widgetIds: ["primary"] }],
    widgets: [{ kind: "trend", id: "primary", title: "Harvest", series: [{ kind: "measure", id: measureIds.views }], chart: "line", periodDays: 30, periodOptions: [7,30] }],
  };
  const body = progress({ measures: [
    series({ measureId:measureIds.views, name:"Harvest", key:"harvest" }, [85,null,null,90]),
    series({ measureId:measureIds.engaged, name:"Losses", key:"losses" }, [2,null,null,0]),
    series({ measureId:measureIds.watched, name:"Other week", key:"other" }, [1,2,null,null]),
  ] });
  mockFetch([{path:api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/progress`),body}]);
  renderWithProviders(<FunctionDashboardWidgets fn={businessFunction()} layout={layout} teamSlug="test" />, {company:company()});
  const table = await screen.findByRole("table", {name:"Recorded results"});
  expect(table).toHaveTextContent("Harvest8590");
  expect(table).toHaveTextContent("Losses20");
  expect(table).not.toHaveTextContent("Other week");
  expect(screen.getByLabelText("Chart period")).toBeVisible();
});
