import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { agentKey, api, ids, writer } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { ApiKeysRow } from "../../../src/components/agents/api-key-reveal";

const keysPath = api(`/companies/${ids.company}/agents/${ids.writer}/api-keys`);
const token = "flywheel_ak_wren_1234567890abcdef";

describe("ApiKeysRow", () => {
  it("counts the standing keys that are not revoked and reveals a new key once", async () => {
    const user = userEvent.setup();
    const calls = mockFetch([
      { path: keysPath, body: { items: [agentKey(), agentKey({ id: ids.key2, name: "old", revokedAt: "2026-10-18T12:00:00.000Z" })] } },
      { method: "POST", path: keysPath, body: { ...agentKey({ id: ids.key2, name: "manual" }), token } },
    ]);
    renderWithProviders(<ApiKeysRow agent={writer()} />);
    expect(await screen.findByText("1 active")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "New key" }));
    const dialog = await screen.findByRole("dialog", { name: "Key for Wren Ito" });
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ name: "manual" });
    expect(within(dialog).getByRole("textbox", { name: "Key for Wren Ito" })).toHaveValue(token);
    expect(dialog).toHaveTextContent("You will not see this key again.");
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByDisplayValue(token)).toBeNull();
  });

  it("copies the key to the clipboard", async () => {
    const user = userEvent.setup();
    mockFetch([
      { path: keysPath, body: { items: [agentKey()] } },
      { method: "POST", path: keysPath, body: { ...agentKey({ id: ids.key2, name: "manual" }), token } },
    ]);
    renderWithProviders(<ApiKeysRow agent={writer()} />);
    await user.click(await screen.findByRole("button", { name: "New key" }));
    const dialog = await screen.findByRole("dialog", { name: "Key for Wren Ito" });
    await user.click(within(dialog).getByRole("button", { name: "Copy key" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Copied"));
    expect(await navigator.clipboard.readText()).toBe(token);
  });
});
