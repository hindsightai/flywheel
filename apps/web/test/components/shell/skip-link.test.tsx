import { screen } from "@testing-library/react";
import { renderWithProviders } from "@test/render";
import { MAIN_CONTENT_ID, SkipLink } from "../../../src/components/shell/skip-link";

describe("SkipLink", () => {
  it("moves the keyboard past the rail to the page's main area", () => {
    renderWithProviders(<SkipLink />);
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", `#${MAIN_CONTENT_ID}`);
  });
});
