import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CHAT_ENDPOINT_STATUSES, CHAT_MESSAGE_CODES, CHAT_PROVIDERS, type ChatEndpoint } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { agent as anAgent, api, company, ids } from "@/test/fixtures";
import { mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { ChatChannels } from "./chat-channels";

const co = company();

const endpoint = (over: Partial<ChatEndpoint> = {}): ChatEndpoint => ({
  id: ids.endpoint,
  provider: "slack",
  publicId: "abc123",
  inboundUrl: "https://hos.example/api/v1/chat/slack/events/abc123",
  status: "active",
  agentId: ids.cmo,
  agentName: "Ada",
  connectionId: ids.connection,
  providerAccountId: "T_WORKSPACE",
  providerAccountLabel: "Acme",
  botExternalId: "U_BOT",
  botDisplayName: "Acme",
  botTokenSecretKey: "SLACK_BOT_TOKEN_ABC123",
  signingSecretKey: "SLACK_SIGNING_SECRET_ABC123",
  capabilities: { threads: true, directMessages: true, messageEdits: false, reactions: false, files: false },
  allowDirectMessages: true,
  requireAtMention: true,
  allowGroupChats: false,
  allowUnlinkedPeople: false,
  concurrencyPolicy: "queue",
  messageCode: "listening",
  messageParams: {},
  lastEventAt: null,
  createdAt: "2026-10-21T10:00:00.000Z",
  updatedAt: "2026-10-21T10:00:00.000Z",
  ...over,
});

const open = (endpoints: ChatEndpoint[], extra: MockRoute[] = []) => {
  const calls = mockFetch([
    { path: api(`/companies/${co.id}/chat/endpoints`), body: { items: endpoints } },
    { path: api(`/companies/${co.id}/agents`), body: { items: [anAgent()] } },
    ...extra,
  ]);
  return { ...renderWithProviders(<ChatChannels companyId={co.id} />, { company: co }), calls };
};

describe("the channels on the Connectors page", () => {
  /**
   * The exact-equality catalogue this file exists for. A code the server can store with no sentence beside it
   * renders as a raw identifier on the page, and nothing else in the build would catch it: the server and the
   * message file are compiled separately.
   */
  it("every message code, status and provider the server can store has a sentence", () => {
    expect(Object.keys(messages.connectors.channels.message).sort()).toEqual([...CHAT_MESSAGE_CODES].sort());
    expect(Object.keys(messages.connectors.channels.status).sort()).toEqual([...CHAT_ENDPOINT_STATUSES].sort());
    expect(Object.keys(messages.connectors.channels.provider).sort()).toEqual([...CHAT_PROVIDERS].sort());
    // The four rules are the door, and each needs a label and the sentence that says what it lets in.
    expect(Object.keys(messages.connectors.channels.rule).sort()).toEqual(Object.keys(messages.connectors.channels.ruleHint).sort());
  });

  it("says which agent speaks on the channel, and where", async () => {
    open([endpoint()]);
    expect(await screen.findByText("Ada answers here")).toBeInTheDocument();
    expect(screen.getByText("In Acme on Slack")).toBeInTheDocument();
    expect(screen.getByText("Listening. Messages here reach this agent, under the rules below.")).toBeInTheDocument();
  });

  /** One card for four providers, so the name and the account line come off the row rather than out of the markup. */
  it("names whichever provider the channel is on", async () => {
    open([endpoint({ provider: "telegram", providerAccountLabel: "@acme_bot", botTokenSecretKey: "TELEGRAM_BOT_TOKEN_ABC123", signingSecretKey: "TELEGRAM_WEBHOOK_SECRET_ABC123" })]);
    expect(await screen.findByText("In @acme_bot on Telegram")).toBeInTheDocument();
  });

  /**
   * Discord and Microsoft do not come to us until an operator pastes this address into their own settings, so the
   * card carries it. Slack and Telegram are told where to knock by the install itself, and theirs is not shown.
   */
  it("shows the inbound address for the two providers that need it pasted, and not for the two that do not", async () => {
    open([endpoint({ provider: "teams", inboundUrl: "https://hos.example/api/v1/chat/teams/events/abc123", signingSecretKey: null })]);
    expect(await screen.findByDisplayValue("https://hos.example/api/v1/chat/teams/events/abc123")).toBeInTheDocument();
  });

  it("does not show an address for a channel that registered its own", async () => {
    open([endpoint()]);
    await screen.findByText("Ada answers here");
    expect(screen.queryByText("This channel's address")).not.toBeInTheDocument();
  });

  it("shows no credential of any kind, only that the channel exists", async () => {
    const { container } = open([endpoint()]);
    await screen.findByText("Ada answers here");
    // The vault key *names* are on the wire so this page and Secrets agree; neither is rendered, and no value exists to render.
    expect(container.textContent).not.toContain("SLACK_BOT_TOKEN_ABC123");
    expect(container.textContent).not.toContain("xoxb");
  });

  it("names the rule that lets a stranger in, and says what it means", async () => {
    open([endpoint({ allowUnlinkedPeople: false })]);
    expect(await screen.findByText("Let people you have not linked use this")).toBeInTheDocument();
    expect(screen.getByText(/only people you have matched to someone in this company/i)).toBeInTheDocument();
  });

  it("turns a rule on with one switch, and sends only that field", async () => {
    const { calls } = open([endpoint({ allowUnlinkedPeople: false })], [{ method: "PATCH", path: api(`/companies/${co.id}/chat/endpoints/${ids.endpoint}`), body: endpoint({ allowUnlinkedPeople: true }) }]);
    const row = (await screen.findByText("Let people you have not linked use this")).closest("li")!;
    await userEvent.click(within(row).getByRole("switch"));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    const patch = calls.find((call) => call.method === "PATCH")!;
    expect(patch.body).toEqual({ allowUnlinkedPeople: true });
  });

  it("says a credential the provider refused is something to do something about", async () => {
    open([endpoint({ status: "attention", messageCode: "token_rejected" })]);
    expect(await screen.findByText("Needs attention")).toBeInTheDocument();
    expect(screen.getByText(/credential was refused/)).toBeInTheDocument();
  });

  it("offers to add one when there are none, and says what a channel is for", async () => {
    open([]);
    expect(await screen.findByText(/No channels yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a channel" })).toBeInTheDocument();
  });

  /** A channel with nobody behind it is a dead door, so the form will not submit without an agent. */
  it("will not start an install until an agent and all three details are given", async () => {
    open([]);
    await userEvent.click(await screen.findByRole("button", { name: "Add a channel" }));
    const submit = await screen.findByRole("button", { name: "Continue to Slack" });
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Client ID"), "1234.5678");
    await userEvent.type(screen.getByLabelText("Client secret"), "sssh");
    await userEvent.type(screen.getByLabelText("Signing secret"), "also-sssh");
    // Still no agent.
    expect(submit).toBeDisabled();
  });

  /**
   * One form, four providers, and the fields are the provider's own. Choosing Telegram must not leave Slack's
   * three boxes on screen for somebody to fill in with a Telegram token.
   */
  it("asks each provider for its own credentials and nobody else's", async () => {
    open([]);
    await userEvent.click(await screen.findByRole("button", { name: "Add a channel" }));
    expect(await screen.findByLabelText("Signing secret")).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText("Where"));
    await userEvent.click(await screen.findByRole("option", { name: "Telegram" }));
    expect(await screen.findByLabelText("Bot token")).toBeInTheDocument();
    expect(screen.queryByLabelText("Signing secret")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Client ID")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add the channel" })).toBeDisabled();
  });

  /** Discord prints its public key for anyone to read. Masking it would say something untrue about it. */
  it("masks every credential it is given and does not mask what is published", async () => {
    open([]);
    await userEvent.click(await screen.findByRole("button", { name: "Add a channel" }));
    await userEvent.click(screen.getByLabelText("Where"));
    await userEvent.click(await screen.findByRole("option", { name: "Discord" }));
    expect(await screen.findByLabelText("Bot token")).toHaveAttribute("type", "password");
    expect(screen.getByLabelText("Client secret")).toHaveAttribute("type", "password");
    expect(screen.getByLabelText("Public key")).not.toHaveAttribute("type", "password");
  });

  /** The door is chosen while it is being hung. Open by default for a week is still open for a week. */
  it("starts the install with the closed defaults, not the open ones", async () => {
    open([]);
    await userEvent.click(await screen.findByRole("button", { name: "Add a channel" }));
    const unlinked = (await screen.findByText("Let people you have not linked use this")).closest("li")!;
    expect(within(unlinked).getByRole("switch")).not.toBeChecked();
    const mention = screen.getByText("Only reply when the agent is named").closest("li")!;
    expect(within(mention).getByRole("switch")).toBeChecked();
  });
});
