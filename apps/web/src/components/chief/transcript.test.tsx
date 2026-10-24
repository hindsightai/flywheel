import { render, screen } from "@testing-library/react";
import { activity, comment, ids } from "@/test/fixtures";
import { spokenTurns, Transcript } from "./transcript";

describe("Transcript", () => {
  it("says the Chief is on her way when nothing has been said yet", () => {
    render(<Transcript items={[{ type: "activity", activity: activity() }]} chiefName="Chief" />);
    expect(screen.getByText("Chief will open the conversation in a moment.")).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("puts an authorless comment on the Chief's side", () => {
    render(<Transcript items={[{ type: "comment", comment: comment({ author: null, body: "From the desk." }) }]} chiefName="Chief" />);
    expect(screen.getByRole("article", { name: "Chief" })).toHaveAttribute("data-side", "left");
  });
});

describe("spokenTurns", () => {
  it("keeps the comments and drops the rest, in thread order", () => {
    const first = comment({ id: ids.comment, body: "first" });
    const second = comment({ id: ids.activity2, author: { kind: "agent", id: ids.ceo }, body: "second" });
    expect(spokenTurns([{ type: "comment", comment: first }, { type: "activity", activity: activity() }, { type: "comment", comment: second }])).toEqual([first, second]);
  });
});
