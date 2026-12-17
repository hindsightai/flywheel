import { render, screen } from "@testing-library/react";
import { Badge } from "../../src/components/badge";

describe("Badge", () => {
  it("applies the three-layer rule for success", () => {
    render(<Badge variant="success">Active</Badge>);
    const el = screen.getByText("Active");
    expect(el.className).toContain("bg-success/10");
    expect(el.className).toContain("border-success/20");
    expect(el.className).toContain("text-success-text");
  });
  it("renders a status dot when asked", () => {
    render(<Badge variant="info" dot>Running</Badge>);
    expect(screen.getByTestId("badge-dot")).toBeInTheDocument();
  });
});
