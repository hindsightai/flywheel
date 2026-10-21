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
  url: "https://connect.composio.dev/mcp",
  userId: null,
  toolCount: null,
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
    open([account(), account({ provider: "arcade", secretKey: "ARCADE_API_KEY", url: null })]);
    expect(screen.getByText("Composio")).toBeInTheDocument();
    expect(screen.getByText("Arcade")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Connect" })).toHaveLength(2);
    // Nothing to check or disconnect until there is an account.
    expect(screen.queryByRole("button", { name: "Check again" })).not.toBeInTheDocument();
  });

  it("says how many tools a connected endpoint exposes", () => {
    open([account({ status: "connected", messageCode: "connected", messageParams: { tools: 312 }, toolCount: 312 })]);
    expect(screen.getByText("Connected. 312 tools available.")).toBeInTheDocument();
    expect(screen.getByText("Connected")).toBeInTheDocument();
  });

  it("one tool is one tool, not 1 tools", () => {
    open([account({ status: "connected", messageCode: "connected", messageParams: { tools: 1 } })]);
    expect(screen.getByText("Connected. 1 tool available.")).toBeInTheDocument();
  });

  /**
   * The distinction the whole status model exists for. A refused key is something the operator must fix; a
   * provider that is down is not, and telling them to check their key would send them to rotate a good one.
   */
  it("tells a refused key apart from a provider that is down", () => {
    const { unmount } = open([account({ status: "rejected", messageCode: "key_rejected" })]);
    expect(screen.getByText(/Composio refused that key/)).toBeInTheDocument();
    unmount();

    open([account({ status: "unreachable", messageCode: "provider_error", messageParams: {} })]);
    expect(screen.getByText(/Your key is probably fine/)).toBeInTheDocument();
    expect(screen.getByText(/try again shortly/)).toBeInTheDocument();
  });

  it("a connected account can be rechecked, replaced or disconnected", () => {
    open([account({ status: "connected", messageCode: "connected", messageParams: { tools: 5 } })]);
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

  /**
   * Composio has one address for every account, so prefilling it means most operators never think about it.
   * An Arcade gateway is created by the operator with the tools they chose, so there is nothing to prefill and
   * guessing would refuse them for a reason they could not see.
   */
  it("prefills Composio's endpoint and leaves Arcade's gateway empty", async () => {
    open([account(), account({ provider: "arcade", secretKey: "ARCADE_API_KEY", url: null })]);
    await userEvent.click(screen.getAllByRole("button", { name: "Connect" })[0]!);
    expect(within(await screen.findByRole("dialog")).getByLabelText("MCP endpoint")).toHaveValue("https://connect.composio.dev/mcp");
  });

  it("will not submit an Arcade account with no gateway to open", async () => {
    open([account({ provider: "arcade", secretKey: "ARCADE_API_KEY", url: null })]);
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("MCP endpoint")).toHaveValue("");
    await userEvent.type(within(dialog).getByLabelText("Arcade API key"), "arc_key");
    await userEvent.type(within(dialog).getByLabelText("Acts as"), "chris@example.com");
    // Key and user are both in; the gateway address is the one thing still missing, and it still refuses.
    expect(within(dialog).getByRole("button", { name: "Connect" })).toBeDisabled();
  });

  /** Both providers issue more than one kind of key and only one kind opens a session. Say which. */
  it("names the kind of Composio key that works here", async () => {
    open([account()]);
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(within(await screen.findByRole("dialog")).getByText(/x-consumer-api-key/)).toBeInTheDocument();
  });

  /**
   * Arcade holds each app authorization against a user, so a gateway that is not told one reaches nobody's
   * accounts and still reports a successful handshake. Composio identifies the account from the key alone, and a
   * field with no answer on its card would be a question nobody can act on.
   */
  it("asks Arcade who its tools act as, and does not ask Composio", async () => {
    const { unmount } = open([account({ provider: "arcade", secretKey: "ARCADE_API_KEY", url: null })]);
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(within(await screen.findByRole("dialog")).getByLabelText("Acts as")).toBeInTheDocument();
    unmount();

    open([account()]);
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(within(await screen.findByRole("dialog")).queryByLabelText("Acts as")).not.toBeInTheDocument();
  });

  it("shows who a connected Arcade account acts as, because it decides what the tools can reach", () => {
    open([account({ provider: "arcade", secretKey: "ARCADE_API_KEY", status: "connected", messageCode: "connected", messageParams: { tools: 9 }, userId: "chris@example.com" })]);
    expect(screen.getByText("Acting as chris@example.com")).toBeInTheDocument();
  });

  it("sends the key to that provider's endpoint, in the body, and nowhere else", async () => {
    const { calls } = open(
      [account()],
      [{ path: api(`/companies/${ids.company}/aggregators/composio`), method: "PUT", body: account({ status: "connected", messageCode: "connected", messageParams: { tools: 2 } }) }],
    );
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Composio API key"), "ck_test_value");
    await userEvent.click(within(dialog).getByRole("button", { name: "Connect" }));

    const put = calls.filter((call) => call.method === "PUT");
    expect(put).toHaveLength(1);
    expect(put[0]!.url).toBe(api(`/companies/${ids.company}/aggregators/composio`));
    expect(put[0]!.body).toEqual({ apiKey: "ck_test_value", url: "https://connect.composio.dev/mcp" });
    // The key belongs in the body of that one request. It must never be in a URL, where it reaches an access log.
    expect(calls.every((call) => !call.url.includes("ck_test_value"))).toBe(true);
  });
});
