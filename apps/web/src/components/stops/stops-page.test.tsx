import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { Stop } from "@hindsight-os/shared";
import { businessFunction, functionIds } from "@/components/teams/test-fixtures";
import { api, company, ids } from "@/test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { StopsPage } from "./stops-page";

const at = "2026-10-29T12:00:00.000Z";
const stopsPath = api(`/companies/${ids.company}/business-functions/${functionIds.shorts}/stops`);

const stop = (overrides: Partial<Stop> = {}): Stop => ({
  id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f01",
  companyId: ids.company,
  businessFunctionId: functionIds.shorts,
  actKey: "publish",
  act: "Publish to YouTube",
  setting: "every_one",
  sampleOneIn: 5,
  canLoosenTo: ["a_sample", "never"],
  cleanInARow: 23,
  changesAsked: 1,
  lastOfferedAt: null,
  createdAt: at,
  updatedAt: at,
  ...overrides,
});

const routes = (items: Stop[], extra: MockRoute[] = []): MockRoute[] => [
  { path: api(`/companies/${ids.company}/business-functions`), body: { items: [businessFunction()] } },
  { path: stopsPath, body: { items } },
  ...extra,
];

describe("StopsPage", () => {
  it("lists one row per stop with the act, the record and where it may move", async () => {
    mockFetch(routes([stop(), stop({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f02", actKey: "change-the-strategy", act: "Change the strategy", canLoosenTo: [], cleanInARow: 0, changesAsked: 0 })]));
    renderWithProviders(<StopsPage />, { company: company() });

    const section = await screen.findByTestId("stops-generated-genius-ai");
    expect(within(section).getByText("Publish to YouTube")).toBeInTheDocument();
    expect(within(section).getByText("Approved with no change: 23 in a row. Changes asked: 1.")).toBeInTheDocument();
    expect(within(section).getByText("Loosens to A sample, Never.")).toBeInTheDocument();
    expect(within(section).getByText("Change the strategy")).toBeInTheDocument();
    expect(within(section).getByText("Never loosens.")).toBeInTheDocument();
    expect(within(section).getByRole("combobox", { name: "How often Publish to YouTube waits" })).toHaveTextContent("Every one");
  });

  /** The control offers a tightening always, and a loosening only where the solution declared one. */
  it("offers the sample and never on the publish stop, and nothing but every one on the stop that never loosens", async () => {
    mockFetch(routes([stop(), stop({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8f02", actKey: "change-the-strategy", act: "Change the strategy", canLoosenTo: [] })]));
    renderWithProviders(<StopsPage />, { company: company() });

    await userEvent.click(await screen.findByRole("combobox", { name: "How often Publish to YouTube waits" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Every one", "One in 5", "Never"]);
    await userEvent.keyboard("{Escape}");

    await userEvent.click(screen.getByRole("combobox", { name: "How often Change the strategy waits" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Every one"]);
  });

  /** A stop set to never still goes back, because tightening is always allowed. */
  it("offers every tightening of a stop the solution said never loosens", async () => {
    mockFetch(routes([stop({ actKey: "reply-to-a-comment", act: "Reply to a comment", setting: "never", canLoosenTo: [] })]));
    renderWithProviders(<StopsPage />, { company: company() });
    await userEvent.click(await screen.findByRole("combobox", { name: "How often Reply to a comment waits" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Every one", "One in 5", "Never"]);
  });

  it("moves the setting and says so", async () => {
    const calls = mockFetch(routes([stop()], [{ method: "PUT", path: `${stopsPath}/publish`, body: stop({ setting: "a_sample" }) }]));
    renderWithProviders(<StopsPage />, { company: company() });

    await userEvent.click(await screen.findByRole("combobox", { name: "How often Publish to YouTube waits" }));
    await userEvent.click(await screen.findByRole("option", { name: "One in 5" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Publish to YouTube now waits on A sample."));
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ setting: "a_sample" });
  });

  /**
   * The server refuses a loosening the solution never offered, and the screen shows its sentence.
   *
   * The control does not offer that value, so this is the other door: a request that arrives any other way is
   * refused, and the person reads why rather than seeing the row change.
   */
  it("shows the server's refusal and leaves the setting where it was", async () => {
    mockFetch(
      routes([stop({ canLoosenTo: ["a_sample"] })], [{ method: "PUT", path: `${stopsPath}/publish`, status: 400, body: apiError("validation_failed", "Publish to YouTube loosens to a sample, and nothing else") }]),
    );
    renderWithProviders(<StopsPage />, { company: company() });

    const control = await screen.findByRole("combobox", { name: "How often Publish to YouTube waits" });
    await userEvent.click(control);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Every one", "One in 5"]);
    await userEvent.click(await screen.findByRole("option", { name: "One in 5" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Publish to YouTube loosens to a sample, and nothing else", undefined));
    expect(screen.getByRole("combobox", { name: "How often Publish to YouTube waits" })).toHaveTextContent("Every one");
  });

  it("says a function waits on nobody when it stops at nothing", async () => {
    mockFetch(routes([]));
    renderWithProviders(<StopsPage />, { company: company() });
    expect(await screen.findByText("Generated Genius AI waits on you for nothing.")).toBeInTheDocument();
  });
});
