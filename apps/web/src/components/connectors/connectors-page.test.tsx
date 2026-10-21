import { screen } from "@testing-library/react";
import { api, company, ids, toolConnection } from "@/test/fixtures";
import { expectOneGradientButton } from "@/test/helpers";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ConnectorsPage } from "./connectors-page";

const co = company();
const connections = (items: unknown[]): MockRoute[] => [{ path: api(`/companies/${ids.company}/tool-connections`), body: { items } }];
const open = () => renderWithProviders(<ConnectorsPage />, { company: co });

describe("the Connectors page", () => {
  it("shows each connection with its health and how many tools it offers", async () => {
    mockFetch(connections([toolConnection({ name: "Notion (team)", health: "healthy", toolCount: 12 })]));
    open();
    expect(await screen.findByText("Notion (team)")).toBeInTheDocument();
    expect(screen.getByText("12 tools")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
  });

  it("one tool is one tool, not 1 tools", async () => {
    // No ICU plurals: `toolCount` and `toolCountOne` are two keys and the component picks.
    mockFetch(connections([toolConnection({ toolCount: 1 })]));
    open();
    expect(await screen.findByText("1 tool")).toBeInTheDocument();
  });

  it("a connection missing its credential says which key, and links to the Secrets page", async () => {
    mockFetch(connections([toolConnection({ health: "missing_secret", credentialKeys: ["NOTION_TOKEN"] })]));
    open();
    expect(await screen.findByText("NOTION_TOKEN is not stored yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add it" })).toHaveAttribute("href", "/c/acme/secrets");
  });

  it("the empty state says what a connection is for and offers one button", async () => {
    mockFetch(connections([]));
    open();
    expect(await screen.findByText("No tools are connected yet.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Connect a tool" })).toHaveLength(1);
  });

  it("exactly one gradient button on the page, and it is Connect a tool", async () => {
    mockFetch(connections([toolConnection({})]));
    const { container } = open();
    await screen.findByText("Notion (team)");
    expectOneGradientButton(container, "Connect a tool");
  });
});
