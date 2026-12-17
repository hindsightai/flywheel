import { render, screen } from "@testing-library/react";
import { IconButton } from "../../src/components/icon-button";

describe("IconButton", () => {
  it("is 28px, rounded-xl, and exposes the active state", () => {
    render(<IconButton aria-label="Toggle" active><span>i</span></IconButton>);
    const b = screen.getByRole("button", { name: "Toggle" });
    expect(b.className).toContain("size-7");
    expect(b.className).toContain("rounded-xl");
    expect(b).toHaveAttribute("data-active", "true");
    expect(b).toHaveAttribute("type", "button");
  });
});
