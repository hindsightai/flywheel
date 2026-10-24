import { screen, within } from "@testing-library/react";
import { api, assumption, finding, ids, secondTask, taskDetail } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { FindingsCard } from "./findings-card";

const base = api(`/companies/${ids.company}`);
const routes = (): MockRoute[] => [{ path: `${base}/tasks/${ids.task2}`, body: taskDetail({ ...secondTask(), title: "Cut four videos and read the retention" }) }];

const renderCard = (findings = [finding()], assumptions = [assumption()]) =>
  renderWithProviders(<FindingsCard findings={findings} assumptions={assumptions} companyId={ids.company} slug="acme" />);

describe("FindingsCard", () => {
  it("is what she found: each fact in her words, the source it was read from, and the day it was read", () => {
    mockFetch(routes());
    renderCard();
    const card = screen.getByTestId("findings-card");
    expect(card).toHaveTextContent("What I found");
    const facts = within(screen.getByRole("list", { name: "Facts" })).getAllByRole("listitem");
    expect(facts).toHaveLength(1);
    expect(facts[0]).toHaveTextContent("The Partner Programme asks for 1,000 subscribers and 4,000 public watch hours in twelve months.");
    expect(within(facts[0]!).getByRole("link", { name: "Source" })).toHaveAttribute("href", "https://support.google.com/youtube/answer/72851");
    expect(facts[0]).toHaveTextContent("read Oct 18, 2026");
    expect(facts[0]).toHaveTextContent("about YouTube monetisation");
  });

  it("shows no source link for a fact that did not come from a page, and never invents one", () => {
    mockFetch(routes());
    renderCard([finding({ sourceUrl: "", appliesTo: "the Boss's six hours a week" })], []);
    const facts = within(screen.getByRole("list", { name: "Facts" })).getAllByRole("listitem");
    expect(within(facts[0]!).queryByRole("link")).toBeNull();
    expect(facts[0]).toHaveTextContent("read Oct 18, 2026");
  });

  it("marks a fact that has been replaced since, so a number resting on it can be argued with", () => {
    mockFetch(routes());
    renderCard([finding({ supersededById: ids.finding2 })], []);
    expect(screen.getByTestId("finding-replaced")).toHaveTextContent("replaced since");
  });

  it("lists what is still to prove, with the task that will settle each one", async () => {
    mockFetch(routes());
    renderCard();
    expect(screen.getByText("Still to prove")).toBeInTheDocument();
    const open = within(screen.getByRole("list", { name: "Assumptions" })).getAllByRole("listitem");
    expect(open).toHaveLength(1);
    expect(open[0]).toHaveTextContent("Retention above forty-five percent is achievable in backcountry skiing.");
    const test = await within(open[0]!).findByRole("link", { name: /ACME-2/ });
    expect(test).toHaveTextContent("The test: ACME-2 Cut four videos and read the retention");
    expect(test).toHaveAttribute("href", "/c/acme/tasks/ACME-2");
  });

  it("says so plainly when nobody has been given the question yet, and leaves a settled guess out", () => {
    mockFetch(routes());
    renderCard([finding()], [assumption({ testTaskId: null }), assumption({ id: ids.finding2, status: "confirmed", statement: "A video takes three hours to make." })]);
    const open = within(screen.getByRole("list", { name: "Assumptions" })).getAllByRole("listitem");
    expect(open).toHaveLength(1);
    expect(open[0]).toHaveTextContent("No test for it yet.");
    expect(screen.getByTestId("findings-card")).not.toHaveTextContent("A video takes three hours to make.");
  });

  it("shows no count and no heading for a half it has nothing in: the evidence is never a zero", () => {
    mockFetch(routes());
    renderCard([], [assumption()]);
    const card = screen.getByTestId("findings-card");
    expect(screen.queryByRole("list", { name: "Facts" })).toBeNull();
    expect(within(card).queryByText("0")).toBeNull();
    expect(screen.getByText("Still to prove")).toBeInTheDocument();
  });
});
