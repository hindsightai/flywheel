import { screen } from "@testing-library/react";
import { api, health, hindsightDown } from "@/test/fixtures";
import { failingFetch, mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ConnectionStatus } from "./connection-status";

describe("ConnectionStatus", () => {
  it("shows both dependencies up with latency and the Hindsight URL", async () => {
    mockFetch([{ path: api("/health"), body: health() }]);
    renderWithProviders(<ConnectionStatus />);
    expect(await screen.findByText("Postgres · 2ms")).toBeInTheDocument();
    expect(screen.getByText("Hindsight · 5ms")).toBeInTheDocument();
    expect(screen.getByText("http://localhost:8888")).toBeInTheDocument();
  });

  it("marks Hindsight down without raising an alert of its own (the shell banner does that)", async () => {
    mockFetch([{ path: api("/health"), body: hindsightDown() }]);
    renderWithProviders(<ConnectionStatus />);
    expect(await screen.findByText("Hindsight · down")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("marks the API down when the request fails", async () => {
    failingFetch();
    renderWithProviders(<ConnectionStatus />);
    expect(await screen.findByText("API unreachable")).toBeInTheDocument();
  });
});
