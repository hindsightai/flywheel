import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, health, hindsightDown } from "@/test/fixtures";
import { failingFetch, mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { HindsightBanner } from "./hindsight-banner";

describe("HindsightBanner", () => {
  it("renders nothing while the memory service is up", async () => {
    mockFetch([{ path: api("/health"), body: health() }]);
    renderWithProviders(<HindsightBanner />);
    await screen.findByTestId("hindsight-banner-ok");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("names the consequence, not the reason, when the memory service is down, and can be dismissed", async () => {
    mockFetch([{ path: api("/health"), body: hindsightDown() }]);
    renderWithProviders(<HindsightBanner />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Memory service unreachable");
    expect(alert).toHaveTextContent("Agents can't learn or remember until it is back.");
    expect(alert).not.toHaveTextContent("ECONNREFUSED");
    expect(alert).not.toHaveTextContent("Hindsight");
    await userEvent.setup().click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("explains when the API itself is unreachable", async () => {
    failingFetch();
    renderWithProviders(<HindsightBanner />);
    expect(await screen.findByRole("alert")).toHaveTextContent("API unreachable");
  });
});
