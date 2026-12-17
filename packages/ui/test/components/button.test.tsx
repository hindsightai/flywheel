import { render, screen } from "@testing-library/react";
import { Button } from "../../src/components/button";

describe("Button", () => {
  it("renders the gradient variant with the brand classes", () => {
    render(<Button variant="gradient">Hire agent</Button>);
    const b = screen.getByRole("button", { name: "Hire agent" });
    expect(b.className).toContain("bg-primary-gradient");
    expect(b.className).toContain("font-semibold");
  });

  it("renders as a child element when asChild is set", () => {
    render(<Button asChild><a href="/x">Go</a></Button>);
    expect(screen.getByRole("link", { name: "Go" })).toBeInTheDocument();
  });
});
