import { render, screen } from "@testing-library/react";
import { CommandDialog, CommandInput, CommandList, CommandEmpty } from "../../src/components/command";

describe("CommandDialog", () => {
  it("names the dialog so screen readers announce it", () => {
    render(
      <CommandDialog open>
        <CommandInput placeholder="Search commands" />
        <CommandList>
          <CommandEmpty>No results.</CommandEmpty>
        </CommandList>
      </CommandDialog>,
    );
    expect(screen.getByRole("dialog", { name: "Command palette" })).toBeInTheDocument();
  });
});
