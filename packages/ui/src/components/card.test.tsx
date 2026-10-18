import { render } from "@testing-library/react";
import { Card } from "./card";

describe("Card", () => {
  it("uses the 16px radius and token border", () => {
    const { container } = render(<Card>x</Card>);
    const el = container.firstElementChild as HTMLElement;
    expect(el.className).toContain("rounded-[16px]");
    expect(el.className).toContain("border-border");
  });
});
