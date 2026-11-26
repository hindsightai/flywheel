import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ToolWays } from "@hindsight-os/shared";
import { company } from "@test/fixtures";
import { renderWithProviders } from "@test/render";
import { WaysList } from "../../../src/components/connectors/ways-list";

const tool = (ways: ToolWays["ways"]): ToolWays => ({ identity: "googleanalytics", name: "Google Analytics", logo: null, connected: ways[0]?.kind === "connected", ways });

describe("WaysList", () => {
  it("names each way in the order the server gives", () => {
    renderWithProviders(<WaysList tool={tool([{ kind: "aggregator", provider: "composio", held: false }, { kind: "browser", signInUrl: "https://analytics.google.com" }])} onConnect={() => {}} />, { company: company() });
    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([expect.stringContaining("Through Composio"), expect.stringContaining("Sign in at analytics.google.com")]);
  });

  it("shows the Composio mark and says the organization does not hold Composio yet", () => {
    renderWithProviders(<WaysList tool={tool([{ kind: "aggregator", provider: "composio", held: false }])} onConnect={() => {}} />, { company: company() });
    expect(screen.getByRole("img", { name: "Composio" })).toBeInTheDocument();
    expect(screen.getByText("Set up Composio first")).toBeInTheDocument();
  });

  it("says a connected tool is connected, and offers no button for it", () => {
    renderWithProviders(<WaysList tool={tool([{ kind: "connected", through: "composio", connectionId: null }])} onConnect={() => {}} />, { company: company() });
    expect(screen.getByText("Connected through Composio")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says the person signs in on the browser way, and that the product never sees the password", () => {
    renderWithProviders(<WaysList tool={tool([{ kind: "browser", signInUrl: "https://analytics.google.com" }])} onConnect={() => {}} />, { company: company() });
    expect(screen.getByText("You sign in yourself. We never see the password.")).toBeInTheDocument();
  });

  it("hands the way to the caller on a click", async () => {
    const onConnect = jest.fn();
    renderWithProviders(<WaysList tool={tool([{ kind: "direct", methodKey: "oauth", label: "Google sign-in", auth: "oauth" }])} onConnect={onConnect} />, { company: company() });
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(onConnect).toHaveBeenCalledWith({ kind: "direct", methodKey: "oauth", label: "Google sign-in", auth: "oauth" });
  });

  it("disables the buttons while a connect is busy", () => {
    renderWithProviders(<WaysList tool={tool([{ kind: "aggregator", provider: "composio", held: false }, { kind: "browser", signInUrl: "https://analytics.google.com" }])} onConnect={() => {}} busy />, { company: company() });
    expect(screen.getAllByRole("button").map((button) => (button as HTMLButtonElement).disabled)).toEqual([true, true]);
  });

  it("disables only the ways the caller cannot start", () => {
    renderWithProviders(
      <WaysList tool={tool([{ kind: "aggregator", provider: "composio", held: false }, { kind: "browser", signInUrl: "https://analytics.google.com" }])} onConnect={() => {}} canConnect={(way) => way.kind !== "browser"} />,
      { company: company() },
    );
    expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
  });

  it("draws no buttons when the caller takes no connect", () => {
    renderWithProviders(<WaysList tool={tool([{ kind: "aggregator", provider: "composio", held: true }, { kind: "browser", signInUrl: "https://analytics.google.com" }])} />, { company: company() });
    expect(screen.queryByRole("button")).toBeNull();
  });
});
