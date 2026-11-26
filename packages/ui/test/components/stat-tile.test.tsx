import { render, screen } from "@testing-library/react";
import { StatTile } from "../../src/components/stat-tile";

describe("StatTile", () => {
  it("formats the value compactly and exposes the exact value", () => {
    render(<StatTile label="Memories" value={244200} />);
    const v = screen.getByText("244.2k");
    expect(v).toHaveAttribute("title", "244,200");
    expect(v.className).toContain("tabular-nums");
  });
  it("pairs a trend with an icon", () => {
    render(<StatTile label="Open tasks" value={48} trend="+12%" trendDirection="up" />);
    expect(screen.getByText("+12%").parentElement?.querySelector("svg")).not.toBeNull();
  });
});
