import { screen, within } from "@testing-library/react";
import { goalDetail, ids, objectiveStructure } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";
import { ObjectiveHeader } from "./objective-header";

const renderHeader = (overrides: Parameters<typeof objectiveStructure>[0] = {}) => renderWithProviders(<ObjectiveHeader companyId={ids.company} structure={objectiveStructure(overrides)} />);

describe("ObjectiveHeader", () => {
  /**
   * §8.1 part 1. The Boss opens this page to answer one question — how will we achieve this — and the header is
   * the short answer: his own sentence, what the Chief did with it and why, the date it is for, and the size of
   * the plan underneath. Four of these numbers are the ones he counted by hand on the walk.
   */
  it("carries the objective, the Chief's decision and her reason, the horizon, and the size of the plan", () => {
    renderHeader();
    const header = screen.getByTestId("objective-header");
    expect(within(header).getByRole("heading", { name: "Launch video 1" })).toBeInTheDocument();
    expect(within(header).getByTestId("objective-decision")).toHaveTextContent("Clarified");
    expect(header).toHaveTextContent("You said a channel runners come back to");
    expect(header).toHaveTextContent("Dec 1, 2026");
    expect(within(header).getByTestId("count-subObjectives")).toHaveTextContent("2");
    expect(within(header).getByTestId("count-keyResults")).toHaveTextContent("3");
    // The split matters more than the total: a plan resting on guesses is a different plan from one resting on facts.
    expect(within(header).getByTestId("count-keyResults")).toHaveTextContent("1 on facts");
    expect(within(header).getByTestId("count-projects")).toHaveTextContent("3");
    expect(within(header).getByTestId("count-openWithBoss")).toHaveTextContent("2");
  });

  /** The project split names only the statuses that have projects in them: "0 cancelled" is not news. */
  it("names only the project statuses that have projects in them", () => {
    renderHeader();
    const projects = screen.getByTestId("count-projects");
    expect(projects).toHaveTextContent("1 planned");
    expect(projects).toHaveTextContent("1 active");
    expect(projects).toHaveTextContent("1 completed");
    expect(projects).not.toHaveTextContent("cancelled");
  });

  /**
   * A goal with no target date has no horizon, and a header that printed one anyway would be printing a date
   * nobody chose. Same for a decision the Chief never recorded: the badge is her claim, not a default.
   */
  it("says nothing about a horizon or a decision when neither was set", () => {
    renderHeader({ objective: goalDetail({ title: "Launch video 1", targetDate: null }), decision: null });
    const header = screen.getByTestId("objective-header");
    expect(within(header).queryByTestId("objective-horizon")).toBeNull();
    expect(within(header).queryByTestId("objective-decision")).toBeNull();
    expect(header).not.toHaveTextContent("—");
  });

  /** `as_is` is the Boss's own sentence, unchanged, and she owes no note for it; an empty note draws nothing. */
  it("draws no reason when the Chief changed nothing", () => {
    renderHeader({ decision: { decision: "as_is", note: "" } });
    expect(screen.getByTestId("objective-decision")).toHaveTextContent("As you said it");
    expect(screen.queryByTestId("objective-decision-note")).toBeNull();
  });
});

/**
 * The page this one replaced carried these controls. Rebuilding it without them left the Boss able to read an
 * objective and unable to say it was finished, which is his call and nobody else's.
 */
describe("the objective's own state", () => {
  it("offers Mark achieved and Abandon while the objective is active", () => {
    renderHeader();
    expect(screen.getByRole("button", { name: "Mark achieved" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abandon objective" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reactivate" })).not.toBeInTheDocument();
  });

  it("offers Reactivate once it is not active, and nothing that would end it twice", () => {
    renderHeader({ objective: goalDetail({ status: "achieved" }) });
    expect(screen.getByRole("button", { name: "Reactivate" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark achieved" })).not.toBeInTheDocument();
  });
});
