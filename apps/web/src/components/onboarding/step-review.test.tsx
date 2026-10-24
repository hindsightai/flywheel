import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { company } from "@/test/fixtures";
import { renderWithProviders } from "@/test/render";
import type { HarnessSelection } from "./step-connect";
import { StepReview } from "./step-review";

const selection: HarnessSelection = { kind: "claude_local", label: "Claude Code" };

describe("StepReview", () => {
  /** P10a: Finish hires the Chief of Staff and nothing else, so the review says so and shows no goal, project or task. */
  it("shows the company, the Chief of Staff, and the harness, and nothing Finish no longer creates", () => {
    renderWithProviders(<StepReview company={company()} selection={selection} pending={false} onBack={jest.fn()} onFinish={jest.fn()} />);
    const rows = screen.getAllByRole("definition").map((dd) => dd.textContent);
    expect(rows).toEqual(["Acme Video", "ChiefYour chief of staff. She opens the conversation and runs the orientation.", "Claude Code"]);
    expect(screen.getAllByRole("term").map((dt) => dt.textContent)).toEqual(["Company", "Chief of Staff", "Runs on"]);
    expect(screen.getByText("Finish hires your Chief of Staff, then opens her conversation so you can tell her what you want.")).toBeInTheDocument();
    expect(screen.queryByText(/goal/i)).toBeNull();
    expect(screen.queryByText(/first task/i)).toBeNull();
    expect(screen.queryByText(/CEO/)).toBeNull();
  });

  it("calls back on Back and Finish, and disables Finish while pending", async () => {
    const user = userEvent.setup();
    const onBack = jest.fn();
    const onFinish = jest.fn();
    const view = renderWithProviders(<StepReview company={company()} selection={selection} pending={false} onBack={onBack} onFinish={onFinish} />);
    await user.click(screen.getByRole("button", { name: "Back" }));
    await user.click(screen.getByRole("button", { name: "Finish" }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onFinish).toHaveBeenCalledTimes(1);
    view.unmount();

    renderWithProviders(<StepReview company={company()} selection={selection} pending onBack={onBack} onFinish={onFinish} />);
    const finishing = screen.getByRole("button", { name: "Finishing…" });
    expect(finishing).toBeDisabled();
    expect(within(finishing).getByText("Finishing…")).toBeInTheDocument();
  });
});
