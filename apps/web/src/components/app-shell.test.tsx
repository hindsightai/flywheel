import { screen } from "@testing-library/react";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { isCompanyRoot } from "@/components/shell/bare-on-root";
import { AppShell } from "./app-shell";

const routes = () => [
  { path: api("/companies/by-slug/acme"), body: company() },
  { path: api(`/companies/${ids.company}/sidebar-badges`), body: { inbox: 0, approvals: 0, decisions: 0, blocked: 0, failedRuns: 0, joinRequests: 0 } },
  { path: api(`/companies/${ids.company}/runs/live`), body: { items: [] } },
];

beforeEach(() => {
  mockFetch(routes());
});

describe("AppShell bareOnRoot", () => {
  it("at the company root renders the children alone: no sidebar, no navigation, the game's ground", () => {
    globalThis.__hosTestPathname = "/c/acme";
    renderWithProviders(
      <AppShell slug="acme" bareOnRoot>
        <p>the game</p>
      </AppShell>,
    );
    expect(screen.getByText("the game")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByRole("main")).toBeNull();
    expect(screen.getByText("the game").parentElement).toHaveClass("bg-[var(--game-night)]");
  });

  it("keeps the shell on every deeper route of the company", async () => {
    globalThis.__hosTestPathname = "/c/acme/agents";
    renderWithProviders(
      <AppShell slug="acme" bareOnRoot>
        <p>a page</p>
      </AppShell>,
    );
    expect(await screen.findByRole("navigation")).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("a page");
  });

  it("without bareOnRoot the root keeps the shell too", async () => {
    globalThis.__hosTestPathname = "/c/acme";
    renderWithProviders(
      <AppShell slug="acme">
        <p>the dashboard</p>
      </AppShell>,
    );
    expect(await screen.findByRole("navigation")).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveTextContent("the dashboard");
  });

  it("is the root only for exactly /c/slug, trailing slash allowed, and never another company", () => {
    expect(isCompanyRoot("/c/acme", "acme")).toBe(true);
    expect(isCompanyRoot("/c/acme/", "acme")).toBe(true);
    expect(isCompanyRoot("/c/acme/overview", "acme")).toBe(false);
    expect(isCompanyRoot("/c/acme-two", "acme")).toBe(false);
    expect(isCompanyRoot("/c/northwind", "acme")).toBe(false);
    expect(isCompanyRoot("/", "acme")).toBe(false);
  });
});
