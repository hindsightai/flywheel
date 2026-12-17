import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, company, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { BrowsersPage } from "../../../src/components/settings/browsers-page";

const companyPath = api(`/companies/${ids.company}`);

/** Task 8.3: the self-hosted browsers' cap, price and egress proxy have a settings page of their own, at /settings/browsers. */
describe("BrowsersPage", () => {
  it("has a header that names the page", () => {
    mockFetch([]);
    renderWithProviders(<BrowsersPage />, { company: company() });
    expect(screen.getByRole("heading", { name: "Browsers", level: 1 })).toBeInTheDocument();
  });

  it("shows the company's browser cap and price and saves a change as a patch of settings.browsers with the rest carried along", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([{ method: "PATCH", path: companyPath, body: (body: unknown) => company(body as Partial<ReturnType<typeof company>>) }]);
    renderWithProviders(<BrowsersPage />, { company: company() });
    const field = screen.getByLabelText("Maximum browser processes");
    expect(field).toHaveValue(2);
    expect(field).toHaveAccessibleDescription("Tasks in the same team can open separate tabs in one browser process. This limit applies across the organization.");
    const price = screen.getByLabelText("Price per browser minute (cents)");
    expect(price).toHaveValue(0);
    expect(price).toHaveAccessibleDescription("Booked to the ledger for every minute a self-hosted browser is open. Zero books nothing.");
    expect(screen.getByRole("button", { name: "Save limits" })).toBeDisabled();
    await user.clear(field);
    await user.type(field, "5");
    await user.clear(price);
    await user.type(price, "12");
    await user.click(screen.getByRole("button", { name: "Save limits" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Browser settings saved"));
    // The egress kind rides along untouched: the patch carries what the page read, so it cannot flip it.
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 }, browsers: { maxOpen: 5, pricePerMinuteCents: 12, egress: { kind: "none" } } } });
  });

  it("sets the egress proxy through its own route, never shows the address back, and clears it", async () => {
    const user = userEvent.setup();
    const egressPath = `${companyPath}/browser-egress`;
    const calls = mockFetch([{ method: "PUT", path: egressPath, body: (body: unknown) => company({ settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 }, browsers: { maxOpen: 2, pricePerMinuteCents: 0, egress: { kind: (body as { proxyUrl: string | null }).proxyUrl === null ? "none" : "proxy" } } } }) }]);
    renderWithProviders(<BrowsersPage />, { company: company() });
    const field = screen.getByLabelText("Egress proxy");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveValue("");
    // P30: an example in the box looks like a value. The box says "Not set" and the help line holds the example.
    expect(field).toHaveAttribute("placeholder", "Not set");
    expect(field).toHaveAccessibleDescription(expect.stringContaining("For example, http://user:pass@host:port."));
    expect(screen.getByTestId("settings-browsers-egress-state")).toHaveTextContent("Not set");
    expect(screen.queryByRole("button", { name: "Clear proxy" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save proxy" })).toBeDisabled();
    await user.type(field, "http://egress-user:egress-pass@gateway.example.net:3128");
    await user.click(screen.getByRole("button", { name: "Save proxy" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Egress proxy saved"));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ proxyUrl: "http://egress-user:egress-pass@gateway.example.net:3128" });
    // The address appears nowhere on the page once sent: the company answers only that one is set.
    expect(document.body.textContent).not.toContain("egress-pass");
    expect(document.body.textContent).not.toContain("gateway.example.net");

    // The company as it comes back with one set (the test's company context is static, so it is rendered afresh):
    // "Set", an empty field again, and a Clear that sends null.
    cleanup();
    renderWithProviders(<BrowsersPage />, { company: company({ settings: { disposition: { skepticism: 3, literalism: 3, empathy: 3 }, browsers: { maxOpen: 2, pricePerMinuteCents: 0, egress: { kind: "proxy" } } } }) });
    expect(screen.getByTestId("settings-browsers-egress-state")).toHaveTextContent("Set");
    expect(screen.getByLabelText("Egress proxy")).toHaveValue("");
    expect(document.body.textContent).not.toContain("gateway.example.net");
    await user.click(screen.getByRole("button", { name: "Clear proxy" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Egress proxy cleared"));
    expect(calls.filter((c) => c.method === "PUT").at(-1)?.body).toEqual({ proxyUrl: null });
  });
});
