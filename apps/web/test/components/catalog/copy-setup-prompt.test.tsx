import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { CopySetupPrompt } from "../../../src/components/catalog/copy-setup-prompt";

const SENTENCE = "Set up Hindsight OS for me. Follow the steps at http://api.test:4800/setup.md. Ask me each question and send only my answers. I connect each tool myself.";

async function openDialog(writeText: jest.Mock) {
  Object.assign(navigator, { clipboard: { writeText } });
  mockFetch([{ path: api("/setup-prompt"), body: { setupUrl: "http://api.test:4800/setup.md" } }]);
  renderWithProviders(<CopySetupPrompt />);
  const open = await screen.findByRole("button", { name: "Copy setup prompt" });
  await waitFor(() => expect(open).toBeEnabled());
  await userEvent.click(open);
}

describe("CopySetupPrompt", () => {
  it("shows the sentence with the server's setup page address before it copies anything", async () => {
    const writeText = jest.fn(async () => {});
    await openDialog(writeText);
    expect(screen.getByText(SENTENCE)).toBeInTheDocument();
    expect(writeText).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith(SENTENCE);
  });

  it("keeps the sentence on screen as text when the browser refuses the clipboard", async () => {
    await openDialog(jest.fn(async () => Promise.reject(new Error("denied"))));
    await userEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(screen.getByText(SENTENCE)).toBeInTheDocument();
  });
});
