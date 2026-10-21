import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AGGREGATOR_MESSAGE_CODES, AGGREGATOR_PROVIDERS, type AggregatorAccount } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { api, company, ids } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { AggregatorAccounts } from "./aggregator-accounts";

const co = company();

const account = (over: Partial<AggregatorAccount> = {}): AggregatorAccount => ({
  provider: "composio",
  status: "not_connected",
  secretKey: "COMPOSIO_API_KEY",
  accountLabel: null,
  catalogCount: null,
  messageCode: "not_connected",
  messageParams: {},
  checkedAt: null,
  updatedAt: null,
  ...over,
});

const open = (accounts: AggregatorAccount[], routes: MockRoute[] = []) => {
  const calls = mockFetch(routes);
  const rendered = renderWithProviders(<AggregatorAccounts companyId={ids.company} accounts={accounts} />, { company: co });
  return { ...rendered, calls };
};

describe("the aggregator accounts", () => {
  /**
   * The exact-equality catalogue this file exists for. A code the server can store with no sentence beside it
   * renders as a raw identifier on the page — `key_rejected` where a sentence should be — and nothing else in the
   * build would catch it, because the server and the message file are compiled separately.
   */
  it("every message code the server can store has a sentence", () => {
    expect(Object.keys(messages.connectors.accounts.message).sort()).toEqual([...AGGREGATOR_MESSAGE_CODES].sort());
    expect(Object.keys(messages.connectors.accounts.provider).sort()).toEqual([...AGGREGATOR_PROVIDERS].sort());
  });

  it("offers a provider that is not connected yet, rather than hiding it", () => {
    open([account(), account({ provider: "arcade", secretKey: "ARCADE_API_KEY" })]);
    expect(screen.getByText("Composio")).toBeInTheDocument();
    expect(screen.getByText("Arcade")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Connect" })).toHaveLength(2);
    // Nothing to check or disconnect until there is an account.
    expect(screen.queryByRole("button", { name: "Check again" })).not.toBeInTheDocument();
  });

  it("says how many services a working account reaches", () => {
    open([account({ status: "connected", messageCode: "connected", messageParams: { services: 312 }, catalogCount: 312 })]);
    expect(screen.getByText("Working. 312 services available.")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
  });

  it("one service is one service, not 1 services", () => {
    open([account({ status: "connected", messageCode: "connected", messageParams: { services: 1 } })]);
    expect(screen.getByText("Working. 1 service available.")).toBeInTheDocument();
  });

  /**
   * The distinction the whole status model exists for. A refused key is something the operator must fix; a
   * provider that is down is not, and telling them to check their key would send them to rotate a good one.
   */
  it("tells a refused key apart from a provider that is down", () => {
    const { unmount } = open([account({ status: "rejected", messageCode: "key_rejected" })]);
    expect(screen.getByText(/Composio refused that key/)).toBeInTheDocument();
    unmount();

    open([account({ status: "unreachable", messageCode: "provider_error", messageParams: { status: 503 } })]);
    expect(screen.getByText(/Your key is probably fine/)).toBeInTheDocument();
    expect(screen.getByText(/503/)).toBeInTheDocument();
  });

  it("a connected account can be rechecked, replaced or disconnected", () => {
    open([account({ status: "connected", messageCode: "connected", messageParams: { services: 5 } })]);
    expect(screen.getByRole("button", { name: "Replace key" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check again" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();
  });

  /** The one credential field in the product. A browser that keeps a copy of it is a copy we did not agree to. */
  it("takes the key in a password field that nothing will autofill or remember", async () => {
    open([account()]);
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    const field = within(await screen.findByRole("dialog")).getByLabelText("Composio API key");
    expect(field).toHaveAttribute("type", "password");
    expect(field).toHaveAttribute("autocomplete", "off");
  });

  it("sends the key to that provider's endpoint, in the body, and nowhere else", async () => {
    const { calls } = open(
      [account()],
      [{ path: api(`/companies/${ids.company}/aggregators/composio`), method: "PUT", body: account({ status: "connected", messageCode: "connected", messageParams: { services: 2 } }) }],
    );
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Composio API key"), "ck_test_value");
    await userEvent.click(within(dialog).getByRole("button", { name: "Connect" }));

    const put = calls.filter((call) => call.method === "PUT");
    expect(put).toHaveLength(1);
    expect(put[0]!.url).toBe(api(`/companies/${ids.company}/aggregators/composio`));
    expect(put[0]!.body).toEqual({ apiKey: "ck_test_value" });
    // The key belongs in the body of that one request. It must never be in a URL, where it reaches an access log.
    expect(calls.every((call) => !call.url.includes("ck_test_value"))).toBe(true);
  });
});
