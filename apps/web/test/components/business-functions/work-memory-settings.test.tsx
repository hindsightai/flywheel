import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { WorkMemorySection } from "@/components/business-functions/work-memory-settings";
import { caseFunction, invoiceType } from "@/components/teams/test-fixtures";
import type { WorkMemorySettings } from "@hindsight-os/shared";
import { api, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";

const type = invoiceType();
const fn = caseFunction({ deliverableTypes: [type] });
const stage = { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9f22", key: "closed", name: "Closed" };
const path = api(`/companies/${ids.company}/business-functions/${fn.id}/work-memory/${type.id}`);

async function openSettings(recentAccounts: WorkMemorySettings["recentAccounts"] = []) {
  const settings: WorkMemorySettings = {
    recentAccounts, policy: { mode: "disabled", terminals: [] }, terminalStages: [stage], suggested: null,
    coverage: { eligible: 0, pending: 0, lastUpdatedAt: null }, missingStageIds: [],
  };
  const calls = mockFetch([
    { path, body: settings },
    { method: "PUT", path, body: (policy: WorkMemorySettings["policy"]) => ({ ...settings, policy }) },
  ]);
  const user = userEvent.setup();
  renderWithProviders(<WorkMemorySection slug="my-org" companyId={ids.company} fn={fn} />);
  await user.click(screen.getByText("Past work memory"));
  const mode = await screen.findByLabelText("Save to team memory");
  const save = screen.getByRole("button", { name: "Save settings" });
  return { user, mode, save, writes: () => calls.filter(call => call.method === "PUT") };
}

it("edits the coverage and stage in a draft and enables capture only on Save", async () => {
  const { user, mode, save, writes } = await openSettings();
  expect(mode).toHaveValue("disabled");
  expect(save).toBeDisabled();
  await user.selectOptions(mode, "exceptions");
  await user.click(screen.getByLabelText("When Closed is complete"));
  await user.clear(screen.getByLabelText("Outcome key"));
  await user.type(screen.getByLabelText("Outcome key"), "resolved");
  expect(writes()).toHaveLength(0);
  await user.click(save);
  expect(await screen.findByText("Settings saved")).toBeInTheDocument();
  expect(writes()).toEqual([{ method: "PUT", url: path, body: {
    mode: "exceptions", terminals: [{ stageId: stage.id, outcome: "resolved", evidence: "approved_summary" }],
  } }]);
});

function uploadFile(content: unknown) {
  const text = JSON.stringify(content);
  const file = new File([text], "work-memory.json", { type: "application/json" });
  // jsdom's File implements the older Blob API.
  Object.defineProperty(file, "text", { value: async () => text });
  return file;
}

it("rejects a foreign preset, loads a matching preset off, and remaps it on explicit opt-in", async () => {
  const { user, mode, save, writes } = await openSettings();
  await user.click(screen.getByText("Transfer settings"));
  const file = screen.getByLabelText("Load settings file");
  const preset = {
    schema: "work-memory-policy/1", typeKey: type.key, isDeliverable: false, deliverableMedia: null,
    mode: "exceptions", captureStopped: true,
    terminals: [{ stageKey: stage.key, outcome: "resolved", evidence: "approved_summary" }],
  };
  await user.upload(file, uploadFile({ ...preset, typeKey: "ticket" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Check the file format");
  expect(save).toBeDisabled();
  await user.upload(file, uploadFile(preset));
  expect(await screen.findByText(/Capture is off in this draft/)).toHaveTextContent("Lead-nominated exceptions");
  expect(mode).toHaveValue("disabled");
  expect(writes()).toHaveLength(0);
  await user.selectOptions(mode, "exceptions");
  expect(screen.getByLabelText("When Closed is complete")).toBeChecked();
  expect(screen.getByLabelText("Include stopped work")).toBeChecked();
  await user.click(save);
  expect(await screen.findByText("Settings saved")).toBeInTheDocument();
  expect(writes()[0]?.body).toEqual({ mode: "exceptions", captureStopped: true,
    terminals: [{ stageId: stage.id, outcome: "resolved", evidence: "approved_summary" }] });
});

it("downloads only portable type settings and stage keys from the unsaved draft", async () => {
  const { user, mode, writes } = await openSettings();
  await user.selectOptions(mode, "all");
  await user.click(screen.getByLabelText("When Closed is complete"));
  await user.click(screen.getByText("Transfer settings"));
  const createUrl = jest.fn((_value: Blob) => "blob:work-memory");
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = createUrl;
  URL.revokeObjectURL = jest.fn();
  let filename = "";
  const click = jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function(this: HTMLAnchorElement) {
    filename = this.download;
  });
  try {
    await user.click(screen.getByRole("button", { name: "Download settings" }));
    expect(filename).toBe(type.key + "-work-memory.json");
    const blob = createUrl.mock.calls[0]![0];
    const contents = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
    expect(JSON.parse(contents)).toEqual({
      schema: "work-memory-policy/1", typeKey: type.key, isDeliverable: false, deliverableMedia: null,
      mode: "all", terminals: [{ stageKey: "closed", outcome: "closed", evidence: "approved_summary" }],
    });
    expect(writes()).toHaveLength(0);
  } finally {
    click.mockRestore();
    URL.createObjectURL = originalCreate;
    URL.revokeObjectURL = originalRevoke;
  }
});

it("shows what was retained independently of delivery and links back to the work", async () => {
  const { user } = await openSettings([{ workProductId: ids.company, title: "First guide", quality: "receipt",
    review: "no_finding", delivery: "delivered", reason: "No eligible source revision attached",
    desiredRevision: 1, acknowledgedRevision: 1, sourcePath: null }]);
  await user.click(await screen.findByText("Inspect finished-work accounts"));
  expect(screen.getByRole("link", { name: "First guide" })).toHaveAttribute("href", `/c/my-org/work/${ids.company}`);
  expect(screen.getByText("Account: receipt. Review: no finding. Delivery: delivered.")).toBeVisible();
  expect(screen.getByText("No eligible source revision attached")).toBeVisible();
});
