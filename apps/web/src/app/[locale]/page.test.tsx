import { render, screen } from "@testing-library/react";
import { QueryProvider } from "@/lib/query-provider";
import { ThemeProvider } from "@/lib/theme-context";
import HomePage from "./page";

describe("HomePage", () => {
  it("renders the product name, the live status section, and the design link", async () => {
    const body = { status: "ok", postgres: { ok: true, latencyMs: 2 }, hindsight: { ok: true, latencyMs: 5, url: "http://localhost:8888" } };
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => body })) as unknown as typeof fetch;
    const page = await HomePage({ params: Promise.resolve({ locale: "en" }) });
    render(<QueryProvider><ThemeProvider>{page}</ThemeProvider></QueryProvider>);
    expect(screen.getByRole("heading", { name: "Hindsight OS" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the design showcase" })).toHaveAttribute("href", "/dev/design");
    expect(await screen.findByText("Hindsight · 5ms")).toBeInTheDocument();
  });
});
