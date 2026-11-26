import { render, screen } from "@testing-library/react";
import { Identity, identityPalette } from "../../src/components/identity";

describe("Identity", () => {
  it("picks a palette from the id, stably, within the ten", () => {
    const a = identityPalette("01a15b2c-65c7-734b-abd5-e905acd4c863");
    expect(a).toBe(identityPalette("01a15b2c-65c7-734b-abd5-e905acd4c863"));
    expect(a).toBeGreaterThanOrEqual(1);
    expect(a).toBeLessThanOrEqual(10);
    expect(identityPalette("a")).not.toBe(identityPalette("b"));
  });

  it("is named after the agent and painted with its palette", () => {
    render(<Identity id="agent-1" name="Growth Lead" />);
    const el = screen.getByRole("img", { name: "Growth Lead" });
    const palette = identityPalette("agent-1");
    expect(el).toHaveAttribute("data-identity-palette", String(palette));
    expect(el.className).toContain("identity-mark");
    expect(el.querySelector("svg")).not.toBeNull();
  });

  it("is a lettered square, not a face, when plain", () => {
    render(<Identity id="skill-1" name="review-protocol" plain />);
    const el = screen.getByRole("img", { name: "review-protocol" });
    expect(el.querySelector("svg")).toBeNull();
    expect(el.textContent).toBe("R");
  });
});
