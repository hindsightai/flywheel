import { act, screen } from "@testing-library/react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client";
import userEvent from "@testing-library/user-event";
import { api, company, health, hindsightDown, ids } from "@test/fixtures";
import { failingFetch, mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { HindsightBanner } from "../../src/components/hindsight-banner";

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
    expect(alert).toHaveTextContent("You cannot create a team until it is back.");
    expect(alert).not.toHaveTextContent("ECONNREFUSED");
    expect(alert).not.toHaveTextContent("Hindsight");
    await userEvent.setup().click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows one plain problem when the organization's agents cannot save files, and no technical reason", async () => {
    const calls = mockFetch([
      { path: api("/health"), body: health() },
      { path: api(`/companies/by-slug/${company().slug}`), body: company() },
      { path: api(`/companies/${ids.company}/runtime-health`), body: { ok: false, problem: "cannot_save_files" } },
    ]);
    renderWithProviders(<HindsightBanner slug={company().slug} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Agents cannot save files on this server.");
    expect(alert).toHaveTextContent("Hindsight OS is retrying.");
    expect(alert).not.toHaveTextContent("bwrap");
    expect(calls.some((call) => call.url === api(`/companies/${ids.company}/runtime-health`))).toBe(true);
  });

  it("explains how to check a worker when shell startup has blocked a task", async () => {
    mockFetch([
      { path: api("/health"), body: health() },
      { path: api(`/companies/by-slug/${company().slug}`), body: company() },
      { path: api(`/companies/${ids.company}/runtime-health`), body: { ok: false, problem: "shell_unavailable" } },
    ]);
    renderWithProviders(<HindsightBanner slug={company().slug} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Run hindsight-os doctor on the worker");
  });

  it("asks for no organization's runtime outside an organization", async () => {
    const calls = mockFetch([{ path: api("/health"), body: health() }]);
    renderWithProviders(<HindsightBanner />);
    await screen.findByTestId("hindsight-banner-ok");
    expect(calls.some((call) => call.url.includes("runtime-health"))).toBe(false);
  });

  it("explains when the API itself is unreachable", async () => {
    failingFetch();
    renderWithProviders(<HindsightBanner />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Server health check failed");
    expect(alert).toHaveTextContent("retry");
    expect(alert).not.toHaveTextContent("pnpm");
  });

  it("shows the HTTP status when the gateway answers with an error", async () => {
    mockFetch([{ path: api("/health"), status: 502 }]);
    renderWithProviders(<HindsightBanner />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("HTTP 502");
    expect(alert).toHaveTextContent(/Checked at [\d:]+ UTC/);
  });

  it.each([
    [401, "Reopen your instance access link"],
    [200, "unexpected response"],
  ])("distinguishes a health response with HTTP %i", async (status, message) => {
    mockFetch([{ path: api("/health"), status: Number(status), body: {} }]);
    renderWithProviders(<HindsightBanner />);
    expect(await screen.findByRole("alert")).toHaveTextContent(String(message));
  });

  it("asks every query on the page again when the server answers again, so the page fills in without a reload", async () => {
    failingFetch();
    function Probe() {
      const { data, error } = useQuery({ queryKey: ["company", "probe"], queryFn: () => apiFetch<{ ok: boolean }>("/probe", { schema: { safeParse: (input: unknown) => ({ success: true as const, data: input as { ok: boolean } }) } }) });
      return <span>{data ? "loaded" : error ? "failed" : "loading"}</span>;
    }
    const { client } = renderWithProviders(
      <>
        <HindsightBanner />
        <Probe />
      </>,
    );
    await screen.findByRole("alert");
    expect(await screen.findByText("failed")).toBeInTheDocument();
    mockFetch([
      { path: api("/health"), body: health() },
      { path: api("/probe"), body: { ok: true } },
    ]);
    await act(() => client.refetchQueries({ queryKey: ["health"] }));
    expect(await screen.findByText("loaded")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
