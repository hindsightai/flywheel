import { screen, within } from "@testing-library/react";
import { api, company, ids, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { businessFunction, deliverable, functionIds, sreFunction, stop, teamRoutes, withTrait, workProduct } from "@/components/teams/test-fixtures";
import { BusinessFunctionPage } from "./business-function-page";

const routes = (extra: Parameters<typeof teamRoutes>[0] = {}) => [
  { path: api("/me"), body: me() },
  { path: api(`/companies/${ids.company}/agents`), body: { items: [] } },
  ...teamRoutes(extra),
];

const render = (slug: string, extra: Parameters<typeof teamRoutes>[0] = {}) => {
  mockFetch(routes(extra));
  return renderWithProviders(<BusinessFunctionPage functionSlug={slug} />, { company: company() });
};

describe("BusinessFunctionPage", () => {
  it("leads with the platform, the name and who approves its work", async () => {
    render("generated-genius-ai");
    expect(await screen.findByRole("heading", { name: "Generated Genius AI" })).toBeInTheDocument();
    expect(await screen.findAllByText("YouTube")).not.toHaveLength(0);
    expect(screen.getByText("Business function of the Video Production team. Local Operator approves its work.")).toBeInTheDocument();
  });

  it("shows its own numbers with the source that would fill them, never a number a person typed", async () => {
    render("generated-genius-ai");
    const tiles = await screen.findByTestId("kpi-tiles");
    expect(within(tiles).getByText("Video views")).toBeInTheDocument();
    expect(within(tiles).getByText("Engaged views")).toBeInTheDocument();
    expect(within(tiles).getByText("Never counted. It counts video rows.")).toBeInTheDocument();
  });

  it("names what it promises", async () => {
    render("generated-genius-ai");
    expect(await screen.findByText("2 slots a day: 08:00, 18:00")).toBeInTheDocument();
  });

  /** Spec section 5.3: work products are a count behind one link, never beside a deliverable. */
  it("counts work products behind one link and keeps them out of the gallery", async () => {
    render("generated-genius-ai", { cases: [deliverable(), workProduct(), workProduct({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f33", identifier: "MEDA-389" })] });
    const products = await screen.findByTestId("work-products");
    expect(within(products).getByText("Fact sheet")).toBeInTheDocument();
    expect(within(products).getByText("2")).toBeInTheDocument();
    expect(within(products).getByRole("link", { name: "Open the board" })).toHaveAttribute("href", "/c/acme/teams/video-production/board");
    // One card, and it is the deliverable.
    expect(screen.getAllByTestId("deliverable-card")).toHaveLength(1);
  });

  /** Spec section 3: the deliverables block is absent, not empty. */
  it("leaves the deliverables block out for a function that produces nothing", async () => {
    render("keep-the-site-up", { functions: [sreFunction()], cases: [] });
    expect(await screen.findByRole("heading", { name: "Keep the site up" })).toBeInTheDocument();
    expect(screen.queryByText("Published work")).toBeNull();
    expect(screen.getByText("Work products")).toBeInTheDocument();
  });

  /** The same function and the same short video type. Only `reviewableOutput` takes the block away. */
  it("leaves the deliverables block out for a function that reviews no output", async () => {
    render("generated-genius-ai", { functions: [withTrait(businessFunction(), "reviewableOutput", false)] });
    expect(await screen.findByRole("heading", { name: "Generated Genius AI" })).toBeInTheDocument();
    expect(screen.queryByText("Published work")).toBeNull();
    expect(screen.queryByTestId("deliverable-card")).toBeNull();
  });

  /**
   * The stored setting, never the one the solution declared.
   *
   * The solution declares `publish` at every one. A person moved it to a sample on the settings screen, and this
   * page read the declared value until P5.3. So the stop is stored at a sample here and the page has to say so.
   */
  it("shows the stop at the setting a person moved it to", async () => {
    render("generated-genius-ai", { stops: { [functionIds.shorts]: [stop({ setting: "a_sample" })] } });
    const approves = await screen.findByTestId("who-approves");
    expect(await within(approves).findByText("Publish to YouTube")).toBeInTheDocument();
    expect(within(approves).getByText("One in 5")).toBeInTheDocument();
    expect(within(approves).queryByText("Every one")).toBeNull();
  });

  it("says nothing waits on you for a function that stops at nothing", async () => {
    render("generated-genius-ai", { stops: {} });
    expect(within(await screen.findByTestId("who-approves")).getByText("Nothing here waits on you.")).toBeInTheDocument();
    expect(screen.queryByText("Publish to YouTube")).toBeNull();
  });

  /** Decision 4: hundreds, all alike, are one row each. The item's own page is the same page either way. */
  it("lists the published work as rows for a function with hundreds of alike work items", async () => {
    render("generated-genius-ai", { functions: [withTrait(businessFunction(), "manyInstances", true)] });
    const table = await screen.findByTestId("work-table");
    expect(within(table).getByRole("link", { name: /Ford/ })).toHaveAttribute("href", `/c/acme/cases/${deliverable().id}`);
    expect(screen.queryByTestId("deliverable-card")).toBeNull();
  });
});
