import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api, company, environment, environmentCapabilities, environmentDeleteImpact, environmentLease, ids, probeResult, secretDetail, statefulSecrets, taskDetail } from "@test/fixtures";
import { expectNoHorizontalOverflow, expectOneGradientButton, selectOption } from "@test/helpers";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { EnvironmentsPage } from "../../../src/components/environments/environments-page";

const co = company();
const base = api(`/companies/${co.id}/environments`);

/** The `Local` row the company was created with, and a sandbox somebody added. */
const local = environment();
const cloud = environment({
  id: ids.environment2,
  name: "Cloud",
  driver: "sandbox",
  provider: "modal",
  isDefault: false,
  config: { appName: "flywheel", image: "node:24", tokenId: { secretKey: "MODAL_TOKEN_ID" } },
  lastProbe: probeResult(),
  activeLeases: 1,
  agentCount: 2,
});

/** The routes the page always asks for. A test's own routes go first, so they win the match. */
const routes = (items = [local], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: base, body: { items } },
  { path: `${base}/capabilities`, body: environmentCapabilities() },
  { path: new RegExp(`/companies/${co.id}/environments/[^/]+/leases$`), body: { items: [] } },
  { path: api(`/companies/${co.id}/secrets`), body: { items: [] } },
];

const open = () => renderWithProviders(<EnvironmentsPage />, { company: co });

/** Open the create dialog and get as far as a chosen provider, which is where the generated form starts. */
const openCreate = async () => {
  await userEvent.click(await screen.findByRole("button", { name: "Add environment" }));
  await selectOption("Driver", "Sandbox");
};

const theList = async () => within(await screen.findByRole("list", { name: "Environments" })).getAllByRole("listitem");

describe("the environments page", () => {
  it("lists the environments with their driver, provider and last probe", async () => {
    mockFetch(routes([cloud, local]));
    open();
    const items = await theList();
    expect(items).toHaveLength(2);
    const cloudCard = items.find((el) => el.textContent?.includes("Cloud"))!;
    expect(within(cloudCard).getByText("Sandbox")).toBeInTheDocument();
    expect(within(cloudCard).getByText("Modal")).toBeInTheDocument();
    expect(within(cloudCard).getByText("Answered")).toBeInTheDocument();
    // Two of them on the local card: the name the company was given it under, and the driver it runs under.
    const localCard = items.find((el) => el.textContent?.includes("Default"))!;
    expect(within(localCard).getAllByText("Local")).toHaveLength(2);
  });

  it("marks the default and says what it means, so an agent with no environment is explained", async () => {
    mockFetch(routes());
    open();
    expect(await screen.findByText("Default — agents with no environment of their own run here")).toBeInTheDocument();
  });

  it("the create dialog offers a provider only after Sandbox is chosen", async () => {
    mockFetch(routes());
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Add environment" }));
    expect(screen.queryByLabelText("Provider")).not.toBeInTheDocument();
    await selectOption("Driver", "Sandbox");
    expect(await screen.findByLabelText("Provider")).toBeInTheDocument();
  });

  it("neither P4a provider offers a reuse control, because neither declares reusable leases", async () => {
    // The page reads the declaration and renders nothing else. Both providers declare `reusableLeases: false` in
    // P4a — Kubernetes because a Job backend holds nothing open, Modal because the SDK offers no liveness check —
    // so there is no field, no toggle, and nothing for an operator to turn on that would not work.
    mockFetch(routes());
    open();
    await openCreate();
    for (const provider of ["Kubernetes", "Modal"]) {
      await selectOption("Provider", provider);
      expect(screen.queryByLabelText(/keep the sandbox between runs/i)).not.toBeInTheDocument();
    }
  });

  it("the four P4b surfaces are never offered, because every provider declares them false", async () => {
    mockFetch(routes());
    open();
    await openCreate();
    await selectOption("Provider", "Modal");
    for (const text of [/capture.*image/i, /setup session/i, /open a terminal/i, /delete.*template/i]) expect(screen.queryByText(text)).not.toBeInTheDocument();
  });

  it("Test connection probes the draft before anything is saved and shows the sentence", async () => {
    const calls = mockFetch(
      routes([local], [
        { method: "POST", path: `${base}/probe-config`, status: 200, body: probeResult() },
        ...statefulSecrets([secretDetail({ key: "MODAL_TOKEN_ID" }), secretDetail({ key: "MODAL_TOKEN_SECRET" })]),
      ]),
    );
    open();
    await openCreate();
    await selectOption("Provider", "Modal");
    await userEvent.clear(screen.getByLabelText("Name"));
    await userEvent.type(screen.getByLabelText("Name"), "Cloud");
    await selectOption("Token ID", "MODAL_TOKEN_ID");
    await selectOption("Token secret", "MODAL_TOKEN_SECRET");
    // The selected row has a Test connection button of its own, so this one is named inside the dialog.
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText("Cloud answered in 1200 ms.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Create" })).toBeEnabled();
    // Nothing was stored: the draft went to probe-config and no environment was posted.
    expect(calls.some((call) => call.method === "POST" && call.url === `${base}/probe-config`)).toBe(true);
    expect(calls.some((call) => call.method === "POST" && call.url === base)).toBe(false);
  });

  it("a failed probe shows the sentence and the provider's words behind a disclosure, not in the sentence", async () => {
    mockFetch(
      routes([local], [
        {
          method: "POST",
          path: `${base}/probe-config`,
          status: 200,
          body: probeResult({ ok: false, code: "environments.probe.failed", providerMessage: "ImagePullBackOff: manifest for node:24 not found" }),
        },
        ...statefulSecrets([secretDetail({ key: "MODAL_TOKEN_ID" }), secretDetail({ key: "MODAL_TOKEN_SECRET" })]),
      ]),
    );
    open();
    await openCreate();
    await selectOption("Provider", "Modal");
    await selectOption("Token ID", "MODAL_TOKEN_ID");
    await selectOption("Token secret", "MODAL_TOKEN_SECRET");
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText("Modal could not start a sandbox with this configuration.")).toBeInTheDocument();
    expect(screen.queryByText(/ImagePullBackOff/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "What the provider said" }));
    expect(await screen.findByText(/ImagePullBackOff/)).toBeInTheDocument();
  });

  it("deleting says what it would take with it before it asks", async () => {
    const calls = mockFetch(
      routes([cloud, local], [
        { path: `${base}/${cloud.id}/delete-impact`, body: environmentDeleteImpact({ agents: [{ id: ids.cmo, name: "Casey Morgan" }], activeLeases: 1 }) },
        { method: "DELETE", path: `${base}/${cloud.id}`, status: 204 },
      ]),
    );
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(await within(confirm).findByText("These agents run here: Casey Morgan.")).toBeInTheDocument();
    expect(within(confirm).getByText("Open leases: 1")).toBeInTheDocument();
    await userEvent.click(within(confirm).getByRole("button", { name: "Delete environment" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE" && call.url === `${base}/${cloud.id}`)).toBe(true));
  });

  it("the leases table shows what is open and offers to end one", async () => {
    const failed = environmentLease({ id: ids.lease2, status: "failed", providerLeaseId: "sb-2", failureReason: "410 Gone: the sandbox is already terminated" });
    const calls = mockFetch(
      routes([cloud], [
        { path: `${base}/${cloud.id}/leases`, body: { items: [environmentLease(), failed] } },
        { method: "POST", path: api(`/companies/${co.id}/environment-leases/${failed.id}/release`), status: 200, body: environmentLease({ id: ids.lease2, status: "released" }) },
      ]),
    );
    open();
    // A lease nobody could clean up is the one that costs money, so its id and the provider's last words are on
    // the row rather than behind anything.
    const row = await screen.findByRole("row", { name: /410 Gone/ });
    expect(within(row).getByText("Failed")).toBeInTheDocument();
    expect(within(row).getByText("sb-2")).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /sb-1/ })).toBeInTheDocument();
    await userEvent.click(within(row).getByRole("button", { name: "End it" }));
    expect(calls.some((call) => call.url.endsWith(`/environment-leases/${failed.id}/release`))).toBe(true);
  });

  /**
   * P4b D3: a browser session is a lease. The row says which it is, because what is still out there behind a
   * `failed` row is a pod for one and a sandbox for the other, and names the task so the operator can get to it.
   */
  it("a browser's lease says so and links the task it was opened on; a run's does not say browser", async () => {
    const browser = environmentLease({ id: ids.lease2, browserSessionId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e6a01", taskId: ids.task1, providerLeaseId: "flywheel-browser-7" });
    mockFetch(
      routes([cloud], [
        { path: `${base}/${cloud.id}/leases`, body: { items: [environmentLease({ runId: ids.run1 }), browser] } },
        { path: api(`/companies/${co.id}/tasks/${ids.task1}`), body: taskDetail() },
      ]),
    );
    open();
    const row = await screen.findByRole("row", { name: /flywheel-browser-7/ });
    expect(within(row).getByText("Browser")).toBeInTheDocument();
    expect(await within(row).findByRole("link", { name: "ACME-1" })).toHaveAttribute("href", `/c/${co.slug}/tasks/ACME-1`);
    const runRow = screen.getByRole("row", { name: /sb-1/ });
    expect(within(runRow).getByText("Run")).toBeInTheDocument();
    expect(within(runRow).queryByText("Browser")).not.toBeInTheDocument();
  });

  it("no credential value is anywhere on the page", async () => {
    mockFetch(routes([cloud]));
    open();
    await screen.findAllByText("Cloud");
    expect(document.body.textContent).not.toContain("ak-live");
    expect(document.body.textContent).toContain("MODAL_TOKEN_ID");
  });

  it("has exactly one gradient button, and it is the one that creates", async () => {
    mockFetch(routes());
    const { container } = open();
    await screen.findByText("Configuration");
    // The label is not optional: it says *which* action is primary, which is the thing being asserted.
    expectOneGradientButton(container, "Add environment");
  });

  it("does not scroll sideways at phone width", async () => {
    mockFetch(routes());
    // This helper takes the element to RENDER, not a container — it renders it itself — and it is async.
    await expectNoHorizontalOverflow(<EnvironmentsPage />, { company: co, settled: "Configuration" });
  });
});
