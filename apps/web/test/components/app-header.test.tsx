import { screen } from "@testing-library/react";
import { api, me, profile } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { AppHeader } from "../../src/components/app-header";

describe("AppHeader", () => {
  /** P9 W1: the header exists only outside a company — onboarding, the instance pages, creating a company. */
  it("is the wordmark and the theme toggle, nothing to choose", () => {
    mockFetch([{ path: api("/me"), body: me() }, { path: api("/me/profile"), body: profile() }]);
    renderWithProviders(<AppHeader bare />);
    expect(screen.getByRole("link", { name: "Hindsight" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toggle theme" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Switch company/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Search/ })).toBeNull();
  });

  it("gives way at phone width: the mark stands in for the wordmark", () => {
    mockFetch([{ path: api("/me"), body: me() }, { path: api("/me/profile"), body: profile() }]);
    renderWithProviders(<AppHeader />);
    const home = screen.getByRole("link", { name: "Hindsight" });
    const images = Array.from(home.querySelectorAll("img"));
    expect(images.find((img) => img.getAttribute("src")?.includes("hindsight-mark"))).toHaveClass("sm:hidden");
    expect(images.find((img) => img.getAttribute("src")?.includes("hindsight-wordmark"))).toHaveClass("hidden");
  });
});
