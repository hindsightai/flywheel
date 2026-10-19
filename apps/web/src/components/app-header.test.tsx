import { screen } from "@testing-library/react";
import { api, me } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AppHeader } from "./app-header";

describe("AppHeader", () => {
  it("carries the company switcher, the palette, and the operator", async () => {
    mockFetch([{ path: api("/me"), body: me() }, { path: api("/companies"), body: { items: [] } }]);
    renderWithProviders(<AppHeader slug="acme" />);
    expect(await screen.findByRole("button", { name: /Switch company/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Search/ })).toBeInTheDocument();
    expect(await screen.findByTitle("Local Operator")).toBeInTheDocument();
  });

  /** Onboarding: a switcher with nothing to switch to and a search over an empty instance are controls that cannot act. */
  it("is bare during onboarding: the wordmark and the theme toggle, nothing to choose", () => {
    mockFetch([{ path: api("/me"), body: me() }]);
    renderWithProviders(<AppHeader bare />);
    expect(screen.getByRole("link", { name: "Hindsight" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Toggle theme" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Switch company/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Search/ })).toBeNull();
    expect(screen.queryByTitle("Local Operator")).toBeNull();
  });
});
