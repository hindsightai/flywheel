import { render, screen } from "@testing-library/react";
import { ids, orgProposalApproval } from "@/test/fixtures";
import { TeamBoard } from "./team-board";

describe("TeamBoard", () => {
  it("names the proposal", () => {
    render(<TeamBoard approval={orgProposalApproval()} companyId={ids.company} />);
    expect(screen.getByTestId("team-board")).toHaveTextContent("The team");
    expect(screen.getByRole("heading", { name: "A team of 4 for the agreed objective" })).toBeInTheDocument();
  });
});
