import { render, screen } from "@testing-library/react";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../../src/components/dropdown-menu";

describe("DropdownMenu", () => {
  /**
   * The fill of a focused item is 1.14:1 against the menu, which a keyboard user cannot see. Every item kind draws
   * a ring in the ring token when the keyboard moves focus to it. The ring is 3:1 or more against the menu.
   */
  it("draws a keyboard focus ring on every kind of item", () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>Open</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuLabel>Label</DropdownMenuLabel>
          <DropdownMenuItem>Plain</DropdownMenuItem>
          <DropdownMenuCheckboxItem checked>Check</DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup value="a">
            <DropdownMenuRadioItem value="a">Radio</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    for (const item of [screen.getByRole("menuitem", { name: "Plain" }), screen.getByRole("menuitemcheckbox", { name: "Check" }), screen.getByRole("menuitemradio", { name: "Radio" })]) {
      expect(item.className).toContain("focus-visible:ring-2");
      expect(item.className).toContain("focus-visible:ring-ring");
    }
  });
});
