import { render } from "@testing-library/react";
import { Card } from "../../src/components/card";

describe("Card", () => {
  it("uses the 16px radius and token border", () => {
    const { container } = render(<Card>x</Card>);
    const el = container.firstElementChild as HTMLElement;
    expect(el.className).toContain("rounded-lg");
    expect(el.className).toContain("border-border");
  });
});
