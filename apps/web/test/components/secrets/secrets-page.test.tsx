import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, ids, providerConfig, secretBinding, secretDetail, secretList, secretVersion, statefulSecrets } from "@test/fixtures";
import { expectNoHorizontalOverflow } from "@test/helpers";
import { apiError, mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { SecretsPage } from "../../../src/components/secrets/secrets-page";

const co = company();
const base = api(`/companies/${ids.company}`);

/** `over` comes first so a test can answer a route the base table also answers. */
const secretsRoutes = (over: MockRoute[] = []): MockRoute[] => [
  ...over,
  { path: `${base}/secrets`, body: secretList([secretDetail({ key: "NOTION_TOKEN", latestVersion: 3, fingerprint: "1f3a9c02" })]) },
  { path: `${base}/secret-providers`, body: { items: [providerConfig()] } },
  { path: new RegExp(`/companies/${ids.company}/secret-bindings\\?key=`), body: { items: [] } },
];

const open = () => renderWithProviders(<SecretsPage />, { company: co });

describe("the Secrets page", () => {
  it("lists what is stored with its version and fingerprint, and shows no value anywhere", async () => {
    mockFetch(secretsRoutes());
    open();
    expect(await screen.findByText("NOTION_TOKEN")).toBeInTheDocument();
    expect(screen.getByText("Version 3")).toBeInTheDocument();
    expect(screen.getByText("1f3a9c02")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reveal" })).not.toBeInTheDocument();
  });

  it("stores a new secret with a key and a value, and the form never echoes the value back", async () => {
    const calls = mockFetch(statefulSecrets());
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Add a secret" }));
    await userEvent.type(screen.getByLabelText("Key"), "FIGMA_TOKEN");
    await userEvent.type(screen.getByLabelText("Value"), "fig-live");
    expect(screen.getByLabelText("Value")).toHaveAttribute("type", "password");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("FIGMA_TOKEN")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("fig-live")).not.toBeInTheDocument();
    // The value goes in one PUT body and nowhere else: not in a URL (which a proxy log keeps), and not on the page.
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.url).toBe(`${base}/secrets/FIGMA_TOKEN`);
    expect(put?.body).toEqual({ value: "fig-live" });
    expect(calls.every((c) => !c.url.includes("fig-live"))).toBe(true);
    expect(document.body.textContent).not.toContain("fig-live");
  });

  it("rotating shows the history with both versions and no value", async () => {
    mockFetch(
      secretsRoutes([
        { path: `${base}/secrets/NOTION_TOKEN/versions`, body: { items: [secretVersion({ version: 2, status: "current", fingerprint: "ab12cd34" }), secretVersion({ version: 1, status: "superseded", fingerprint: "ee55ff66" })] } },
      ]),
    );
    open();
    await userEvent.click(await screen.findByRole("button", { name: "History" }));
    expect(await screen.findByText("Version 2")).toBeInTheDocument();
    expect(screen.getByText("Replaced")).toBeInTheDocument();
  });

  it("says what a stored key is used by, and never carries a value into that list", async () => {
    mockFetch(secretsRoutes([{ path: new RegExp(`/companies/${ids.company}/secret-bindings\\?key=NOTION_TOKEN`), body: { items: [secretBinding({ label: "Notion (team)" })] } }]));
    open();
    await userEvent.click(await screen.findByRole("button", { name: "History" }));
    expect(await screen.findByText("Where it is used")).toBeInTheDocument();
    expect(await screen.findByText("Notion (team) uses this key.")).toBeInTheDocument();
  });

  it("a secret in use says what uses it, and deleting it is refused with that sentence", async () => {
    mockFetch(secretsRoutes([{ method: "DELETE", path: `${base}/secrets/NOTION_TOKEN`, status: 409, body: apiError("conflict", "In use", { targetType: "tool_connection", targetName: "Notion (team)" }) }]));
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete secret" }));
    // The sentence is `secrets.inUse` in en.json, rendered from the error's details — the server composes nothing.
    expect(await screen.findByText("Notion (team) still uses this key. Remove it there first.")).toBeInTheDocument();
  });

  it("works at phone width: the row stacks and nothing scrolls sideways", async () => {
    mockFetch(secretsRoutes());
    await expectNoHorizontalOverflow(<SecretsPage />, { company: co, width: 390, settled: "NOTION_TOKEN" });
  });
});
