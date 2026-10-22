import { screen } from "@testing-library/react";
import { api, me, session } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AppHeader } from "./app-header";

describe("AppHeader", () => {
  it("carries the company switcher, the palette, and the operator", async () => {
    mockFetch([{ path: api("/me"), body: me() }, { path: api("/auth/session"), body: session() }, { path: api("/companies"), body: { items: [] } }]);
    renderWithProviders(<AppHeader slug="acme" />);
    expect(await screen.findByRole("button", { name: /Switch company/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Search/ })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Account menu/ })).toBeInTheDocument();
  });

  /** Onboarding: a switcher with nothing to switch to and a search over an empty instance are controls that cannot act. */
  it("is bare during onboarding: the wordmark and the theme toggle, nothing to choose", () => {
    mockFetch([{ path: api("/me"), body: me() }, { path: api("/auth/session"), body: session() }]);
    renderWithProviders(<AppHeader bare />);
    expect(screen.getByRole("link", { name: "Hindsight" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toggle theme" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Switch company/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Search/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Account menu/ })).toBeNull();
  });

  /**
   * At 390px the header used to push the page to 459px (/companies/new) and 545px (a company page). What gives way, in
   * order: the lockup (the square mark stands in for the 171px wordmark), the search button's label and shortcut hint,
   * the side padding and gaps, and last the company name's own characters. No control leaves the header, and the home
   * link keeps the same name at every width.
   */
  it("gives way at phone width without losing a control: the mark stands in for the wordmark", async () => {
    mockFetch([{ path: api("/me"), body: me() }, { path: api("/auth/session"), body: session() }, { path: api("/companies"), body: { items: [] } }]);
    renderWithProviders(<AppHeader slug="acme" />);
    const home = screen.getByRole("link", { name: "Hindsight" });
    const images = Array.from(home.querySelectorAll("img"));
    const mark = images.find((img) => img.getAttribute("src")?.includes("hindsight-mark"));
    const wordmark = images.find((img) => img.getAttribute("src")?.includes("hindsight-wordmark"));
    expect(mark).toHaveClass("sm:hidden");
    expect(wordmark).toHaveClass("hidden");
    // Every control is still reachable.
    expect(await screen.findByRole("button", { name: /Switch company/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toggle theme" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /Account menu/ })).toBeInTheDocument();
  });
});
