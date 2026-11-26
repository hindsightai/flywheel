import { screen, waitFor } from "@testing-library/react";
import { anUpdate, instanceRoute } from "@test/instance-fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { UpdateNotice } from "../../../src/components/shell/update-notice";

describe("UpdateNotice", () => {
  it("links to the Updates page when a new version exists", async () => {
    mockFetch([instanceRoute({ update: anUpdate })]);
    renderWithProviders(<UpdateNotice slug="acme" layout="full" />);
    expect(await screen.findByRole("link", { name: "Update available: 0.3.0" })).toHaveAttribute("href", "/c/acme/settings/updates");
  });

  it("shows nothing when there is no update", async () => {
    const calls = mockFetch([instanceRoute()]);
    renderWithProviders(<UpdateNotice slug="acme" layout="full" />);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("link")).toBeNull();
  });
});
