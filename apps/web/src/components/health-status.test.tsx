import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HealthStatus } from "./health-status";

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

// jsdom has no global Response, so the mock returns the minimal shape fetchHealth uses.
function mockHealth(body: unknown, status = 200) {
  global.fetch = jest.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body })) as unknown as typeof fetch;
}

describe("HealthStatus", () => {
  it("shows both dependencies up with latency", async () => {
    mockHealth({ status: "ok", postgres: { ok: true, latencyMs: 3 }, hindsight: { ok: true, latencyMs: 9, url: "http://localhost:8888" } });
    renderWithQuery(<HealthStatus />);
    expect(await screen.findByText("Postgres · 3ms")).toBeInTheDocument();
    expect(screen.getByText("Hindsight · 9ms")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the outage banner with the real reason when Hindsight is down", async () => {
    mockHealth({ status: "degraded", postgres: { ok: true, latencyMs: 3 }, hindsight: { ok: false, latencyMs: 12, url: "http://localhost:8888", error: "connect ECONNREFUSED 127.0.0.1:8888" } });
    renderWithQuery(<HealthStatus />);
    expect(await screen.findByRole("alert")).toHaveTextContent("connect ECONNREFUSED 127.0.0.1:8888");
    expect(screen.getByText("Hindsight · down")).toBeInTheDocument();
  });

  it("shows an API-down banner when the request fails", async () => {
    mockHealth({ error: "nope" }, 502);
    renderWithQuery(<HealthStatus />);
    expect(await screen.findByRole("alert")).toHaveTextContent("API unreachable");
  });
});
