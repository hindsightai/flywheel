import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { DecisionQueue } from "@hindsight-os/shared";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { DecisionQueuesPanel } from "./decision-queues-panel";

const base = api(`/companies/${ids.company}`);

const queue = (overrides: Partial<DecisionQueue> = {}): DecisionQueue => ({
  key: "release-readiness",
  name: "Release readiness",
  description: "",
  seedRule: null,
  position: 0,
  openCount: 0,
  ...overrides,
});

const routes = (items: DecisionQueue[], extra: MockRoute[] = []): MockRoute[] => [
  ...extra,
  { path: `${base}/decision-queues`, body: { items } },
  { method: "POST" as const, path: `${base}/decision-queues`, status: 201, body: queue() },
];

const render = () => renderWithProviders(<DecisionQueuesPanel companyId={ids.company} slug="acme" />, { company: company() });

describe("DecisionQueuesPanel", () => {
  it("says a queue nobody has given a rule is filled by hand", async () => {
    mockFetch(routes([queue()]));
    render();
    expect(await screen.findByText("Release readiness")).toBeInTheDocument();
    expect(screen.getByText("Nothing automatically")).toBeInTheDocument();
  });

  it("does not call a queue with a rule hand-filled", async () => {
    mockFetch(routes([queue({ seedRule: { urgency: "now", raisedByKind: null } })]));
    render();
    await screen.findByText("Release readiness");
    expect(screen.queryByText("Nothing automatically")).toBeNull();
  });

  /**
   * Two fields and no expression language.
   *
   * A rule nobody can read is a rule nobody trusts, so the rule is "which urgency" and "who raised it" —
   * and leaving both as Anything means no rule at all rather than a rule that claims everything.
   */
  it("sends no rule when both fields are left as Anything", async () => {
    const calls = mockFetch(routes([]));
    render();
    await userEvent.click(await screen.findByRole("button", { name: "New queue" }));
    await userEvent.type(screen.getByLabelText("Key"), "release-readiness");
    await userEvent.type(screen.getByLabelText("Name"), "Release readiness");
    await userEvent.click(screen.getByRole("button", { name: "Create queue" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ key: "release-readiness", name: "Release readiness", description: "", seedRule: null });
  });

  it("sends the rule when one of the two fields is set", async () => {
    const calls = mockFetch(routes([]));
    render();
    await userEvent.click(await screen.findByRole("button", { name: "New queue" }));
    await userEvent.type(screen.getByLabelText("Key"), "urgent");
    await userEvent.type(screen.getByLabelText("Name"), "Urgent");
    await userEvent.click(screen.getByRole("combobox", { name: "Only this urgency" }));
    await userEvent.click(await screen.findByRole("option", { name: "Now" }));
    await userEvent.click(screen.getByRole("button", { name: "Create queue" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST")).toBe(true));
    expect(calls.find((call) => call.method === "POST")?.body).toEqual({ key: "urgent", name: "Urgent", description: "", seedRule: { urgency: "now", raisedByKind: null } });
  });

  it("reruns a queue's rule from the row", async () => {
    const calls = mockFetch(routes([queue()], [{ method: "POST" as const, path: `${base}/decision-queues/release-readiness/reseed`, status: 200, body: queue() }]));
    render();
    await userEvent.click(await screen.findByRole("button", { name: "Run the rule again" }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/reseed"))).toBe(true));
  });

  it("removes a queue from the row", async () => {
    const calls = mockFetch(routes([queue()], [{ method: "DELETE" as const, path: `${base}/decision-queues/release-readiness`, status: 204 }]));
    render();
    await userEvent.click(await screen.findByRole("button", { name: "Remove queue" }));
    await waitFor(() => expect(calls.some((call) => call.method === "DELETE")).toBe(true));
  });
});
