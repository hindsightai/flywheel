import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@test/render";
import { Disclosure } from "../../src/components/disclosure";

describe("Disclosure", () => {
  it("keeps its content out of the DOM until opened, closes again, and opens itself when forced", async () => {
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(
      <Disclosure label="More">
        <input aria-label="Hidden field" />
      </Disclosure>,
    );
    const toggle = screen.getByRole("button", { name: "More" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("textbox")).toBeNull();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("textbox", { name: "Hidden field" })).toBeInTheDocument();
    await user.click(toggle);
    expect(screen.queryByRole("textbox")).toBeNull();
    rerender(
      <Disclosure label="More" forceOpen>
        <input aria-label="Hidden field" />
      </Disclosure>,
    );
    expect(screen.getByRole("textbox", { name: "Hidden field" })).toBeInTheDocument();
  });
});
