import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api } from "@test/fixtures";
import { instanceRoute } from "@test/instance-fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { UpdatedBanner } from "../../../src/components/shell/updated-banner";

const updated = { version: "0.3.0", notes: ["Agents retry a failed run once."] };

describe("UpdatedBanner", () => {
  it("says the new version, and shows what changed behind a button", async () => {
    mockFetch([instanceRoute({ version: "0.3.0", updated })]);
    renderWithProviders(<UpdatedBanner />);
    expect(await screen.findByText("Hindsight OS is now 0.3.0")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: "What changed" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Agents retry a failed run once.");
    expect(dialog).toHaveAccessibleDescription("These are the release notes of 0.3.0.");
  });

  it("shows nothing when no version just arrived", async () => {
    const calls = mockFetch([instanceRoute()]);
    renderWithProviders(<UpdatedBanner />);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(/Hindsight OS is now/)).toBeNull();
  });

  it("closing it acknowledges the version, and it does not come back", async () => {
    let acknowledged = false;
    const calls = mockFetch([
      { path: api("/instance"), body: () => ({ ...instanceRoute({ version: "0.3.0", updated: acknowledged ? null : updated }).body }) },
      {
        method: "POST",
        path: api("/instance/acknowledge-version"),
        status: 204,
        body: () => {
          acknowledged = true;
          return null;
        },
      },
    ]);
    renderWithProviders(<UpdatedBanner />);
    await screen.findByText("Hindsight OS is now 0.3.0");
    await userEvent.setup().click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByText("Hindsight OS is now 0.3.0")).toBeNull());
    expect(calls.some((call) => call.method === "POST" && call.url === api("/instance/acknowledge-version"))).toBe(true);
  });
});
