import { render, screen } from "@testing-library/react";
import { Slider } from "../../src/components/slider";

describe("Slider", () => {
  it("forwards the accessible name to the thumb that carries role=slider", () => {
    render(<Slider aria-label="Relevance threshold" defaultValue={[40]} max={100} step={1} />);
    expect(screen.getByRole("slider", { name: "Relevance threshold" })).toBeInTheDocument();
  });
});
