import { render, screen } from "@testing-library/react";
import { Avatar } from "../../src/components/avatar";

describe("Avatar", () => {
  it("renders initials on the brand gradient", () => {
    render(<Avatar name="Chris Latimer" />);
    const el = screen.getByLabelText("Chris Latimer");
    expect(el.textContent).toBe("CL");
    expect(el.className).toContain("bg-primary-gradient");
  });
});
