import { render, screen } from "@testing-library/react";
import { chiefState, ids } from "@/test/fixtures";
import { OkrBoard } from "./okr-board";

describe("OkrBoard", () => {
  it("names the objective and says whether it is agreed", () => {
    const goal = chiefState().draftGoal!;
    render(<OkrBoard goal={goal} agreed={false} companyId={ids.company} />);
    const board = screen.getByTestId("okr-board");
    expect(board).toHaveTextContent("The objective");
    expect(screen.getByRole("heading", { name: "Launch video 1" })).toBeInTheDocument();
    expect(board).toHaveAttribute("data-agreed", "false");
  });
});
