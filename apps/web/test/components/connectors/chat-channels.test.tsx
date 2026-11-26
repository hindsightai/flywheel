import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CHAT_ENDPOINT_STATUSES, CHAT_MESSAGE_CODES, CHAT_PROVIDERS, type ChatEndpoint } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { agent as anAgent, api, company, ids, me } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { ChatChannels } from "../../../src/components/connectors/chat-channels";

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
  appPrivateKeySecretKey: null,
  providerAppId: null,
  repositorySelection: null,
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

const principal = (over: Partial<{ id: string; externalId: string; displayName: string | null; handle: string | null }> = {}) => ({
  id: ids.principal,
  externalId: "U_COLLEAGUE",
  displayName: "Sam Rivera",
  handle: "sam",
  ...over,
});

const open = (endpoints: ChatEndpoint[], extra: MockRoute[] = [], people: ReturnType<typeof principal>[] = []) => {
  const calls = mockFetch([
    { path: api(`/companies/${co.id}/chat/endpoints`), body: { items: endpoints } },
    { path: api(`/companies/${co.id}/agents`), body: { items: [anAgent()] } },
    { path: /\/principals$/u, body: { items: people } },
    { path: api("/me"), body: me() },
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
    // And every provider has the sentence that says where it is installed, since that is not the same sentence.
    expect(Object.keys(messages.connectors.channels.where).sort()).toEqual([...CHAT_PROVIDERS].sort());
    // The four rules are the door, and each needs a label and the sentence that says what it lets in.
    expect(Object.keys(messages.connectors.channels.rule).sort()).toEqual(Object.keys(messages.connectors.channels.ruleHint).sort());
  });

  it("says which agent speaks on the channel, and where", async () => {
    open([endpoint()]);
    expect(await screen.findByText("Ada answers here")).toBeInTheDocument();
    expect(screen.getByText("In the Acme Slack workspace")).toBeInTheDocument();
    expect(screen.getByText("Listening. Messages here reach this agent, under the rules below.")).toBeInTheDocument();
  });

  /**
   * One card for every provider, so the name and the account line come off the row rather than out of the markup
   * — and each provider gets its own sentence rather than one shared one with its name substituted in. A Slack
   * workspace is not a GitHub account, a Telegram bot is neither, and an inbox is none of the three; "In
   * support@acme.com on Email" is grammatical and tells an operator nothing.
   */
  it("names whichever provider the channel is on, in that provider's own terms", async () => {
    open([endpoint({ provider: "telegram", providerAccountLabel: "@acme_bot", botTokenSecretKey: "TELEGRAM_BOT_TOKEN_ABC123", signingSecretKey: "TELEGRAM_WEBHOOK_SECRET_ABC123" })]);
    expect(await screen.findByText("As @acme_bot on Telegram")).toBeInTheDocument();
  });

  /** And every provider the server can store has such a sentence, or a card renders a raw key where it should read. */
  it("has a where-sentence for every provider", () => {
    expect(Object.keys(messages.connectors.channels.where).sort()).toEqual([...CHAT_PROVIDERS].sort());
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
    expect(screen.getByText(/only people you have matched to someone in this organization/i)).toBeInTheDocument();
  });

  it("turns a rule on with one switch, and sends only that field", async () => {
    const { calls } = open([endpoint({ allowUnlinkedPeople: false })], [{ method: "PATCH", path: api(`/companies/${co.id}/chat/endpoints/${ids.endpoint}`), body: endpoint({ allowUnlinkedPeople: true }) }]);
    const row = (await screen.findByText("Let people you have not linked use this")).closest("li")!;
    await userEvent.click(within(row).getByRole("switch"));
    await waitFor(() => expect(calls.some((call) => call.method === "PATCH")).toBe(true));
    const patch = calls.find((call) => call.method === "PATCH")!;
    expect(patch.body).toEqual({ allowUnlinkedPeople: true });
  });

  it("says a credential the provider refused is something to do something about, and names the provider", async () => {
    open([endpoint({ status: "attention", messageCode: "token_rejected", messageParams: { provider: "Slack" } })]);
    expect(await screen.findByText("Needs attention")).toBeInTheDocument();
    expect(screen.getByText(/Slack refused this channel’s credential/)).toBeInTheDocument();
  });

  /** The same card, the same switches, a different provider: a GitHub channel is not a second kind of thing. */
  it("renders a GitHub channel as a channel, and says where it is installed in GitHub's terms", async () => {
    open([endpoint({ provider: "github", providerAccountLabel: "acme", botTokenSecretKey: null, appPrivateKeySecretKey: "GITHUB_APP_PRIVATE_KEY_ABC123", providerAppId: "4242", repositorySelection: "selected" })]);
    expect(await screen.findByText("Ada answers here")).toBeInTheDocument();
    expect(screen.getByText("On the acme GitHub account")).toBeInTheDocument();
    expect(screen.getByText("Let people you have not linked use this")).toBeInTheDocument();
  });

  /**
   * An email channel is the same card with a different provider behind it: the address it answers at instead of
   * a workspace, and no switch for a rule email does not have. A control for a mention rule on a mailbox would
   * be a control that does nothing, which is worse than an absent one.
   */
  it("says where an email channel answers, and does not offer it a mention rule", async () => {
    open([endpoint({ provider: "email", providerAccountLabel: "support@acme.test", botExternalId: "support@acme.test", requireAtMention: false })]);
    expect(await screen.findByText("Mail to support@acme.test reaches this agent")).toBeInTheDocument();
    expect(screen.queryByText("Only reply when the agent is named")).not.toBeInTheDocument();
    expect(screen.getByText("Let people you have not linked use this")).toBeInTheDocument();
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

/**
 * The complaint this section answers, which is not a missing feature but an invisible one.
 *
 * A channel refuses an unlinked person, and that default is right — an unlinked person can inform these agents
 * but never direct them. What was wrong is that it was silent: a colleague posts, nothing happens, and from the
 * operator's chair that is indistinguishable from a broken install.
 */
describe("people in a channel nobody has linked", () => {
  it("every sentence the people section needs exists", () => {
    expect(Object.keys(messages.connectors.channels.people).sort()).toEqual(["hintAdmitted", "hintRefused", "linking", "oneOperator", "thisIsMe", "title"]);
  });

  it("names whoever has spoken here that nobody has vouched for", async () => {
    open([endpoint()], [], [principal()]);
    expect(await screen.findByText("Sam Rivera")).toBeInTheDocument();
    expect(screen.getByText("1 person here is not linked to anyone in Hindsight")).toBeInTheDocument();
  });

  /** Falls back through the names the provider actually gave us, rather than rendering a blank row. */
  it("uses a handle, then the external id, when there is no display name", async () => {
    open([endpoint()], [], [principal({ displayName: null }), principal({ id: ids.comment, displayName: null, handle: null, externalId: "U_NOBODY" })]);
    expect(await screen.findByText("@sam")).toBeInTheDocument();
    expect(screen.getByText("U_NOBODY")).toBeInTheDocument();
  });

  /** The two outcomes differ, and the switch above decides which: saying the wrong one sends the operator the wrong way. */
  it("says whether their messages are ignored or merely powerless", async () => {
    open([endpoint({ allowUnlinkedPeople: false })], [], [principal()]);
    expect(await screen.findByText("Their messages are being ignored. Link someone to let them direct this agent.")).toBeInTheDocument();

    open([endpoint({ allowUnlinkedPeople: true })], [], [principal()]);
    expect(await screen.findAllByText("Their messages reach this agent as context, but cannot direct it until they are linked.")).not.toHaveLength(0);
  });

  it("links a person to the operator, and says so to the server", async () => {
    const { calls } = open([endpoint()], [{ method: "POST", path: /\/identity-links$/u, status: 204 }], [principal()]);
    await userEvent.click(await screen.findByRole("button", { name: "This is me" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/identity-links"))).toBeDefined());
    expect(calls.find((call) => call.url.endsWith("/identity-links"))?.body).toEqual({ principalId: ids.principal, userId: ids.operator });
  });

  /**
   * Nobody unlinked means nothing to say, heading included. Asserting only the absent button would pass with the
   * early return deleted — the list would simply render empty under "0 people here are not linked to anyone",
   * which is a worse page than no section at all.
   */
  it("shows nothing at all when everyone who has spoken is linked", async () => {
    open([endpoint()], [], []);
    expect(await screen.findByText("Ada answers here")).toBeInTheDocument();
    expect(screen.queryByText(/is not linked to anyone in Hindsight|are not linked to anyone in Hindsight/u)).not.toBeInTheDocument();
    expect(screen.queryByText("You are the only person this instance knows about, so you are the only one to link to for now.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "This is me" })).not.toBeInTheDocument();
  });
});

/**
 * Connecting a mailbox, which until now had no way in but curl.
 *
 * Slack and email are the same object with the same rules, asked for differently: Slack needs an app's three
 * credentials and a round trip through Slack's consent page, a mailbox needs a key and an address and is
 * finished when the request answers. So the dialog asks which first, and that answer decides the fields.
 */
describe("connecting a mailbox", () => {
  const openDialog = async (extra: MockRoute[] = []) => {
    const result = open([], extra);
    await userEvent.click(await screen.findByRole("button", { name: "Add a channel" }));
    await userEvent.click(await screen.findByRole("combobox", { name: /Where/u }));
    await userEvent.click(await screen.findByRole("option", { name: "Email" }));
    return result;
  };

  it("asks for an address and a key instead of Slack's three credentials", async () => {
    await openDialog();
    expect(await screen.findByLabelText("Inbox address")).toBeInTheDocument();
    expect(screen.getByLabelText("AgentMail API key")).toBeInTheDocument();
    expect(screen.queryByLabelText("Signing secret")).not.toBeInTheDocument();
  });

  /** The key is a credential and is typed like one: nothing offers to remember it and nothing reads it back. */
  it("takes the key in a password field that nothing will autofill", async () => {
    await openDialog();
    const key = await screen.findByLabelText("AgentMail API key");
    expect(key).toHaveAttribute("type", "password");
    expect(key).toHaveAttribute("autocomplete", "off");
  });

  /** There is no @mention in a mail message, so a switch for it would be a rule with nothing to apply to. */
  it("does not offer a mention rule for a mailbox", async () => {
    await openDialog();
    expect(await screen.findByText("Let people you have not linked use this")).toBeInTheDocument();
    expect(screen.queryByText("Only reply when the agent is named")).not.toBeInTheDocument();
  });

  it("sends the key and address to the email install, with the closed defaults", async () => {
    const { calls } = await openDialog([{ method: "POST", path: /\/chat\/endpoints\/email\/install$/u, status: 200, body: endpoint({ provider: "email", providerAccountLabel: "support@acme.com" }) }]);
    await userEvent.click(await screen.findByRole("combobox", { name: /Who answers/u }));
    await userEvent.click(await screen.findByRole("option", { name: "Casey Morgan" }));
    await userEvent.type(await screen.findByLabelText("Inbox address"), "support@acme.com");
    await userEvent.type(screen.getByLabelText("AgentMail API key"), "am_live_secret");
    await userEvent.click(screen.getByRole("button", { name: "Add the channel" }));

    await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/email/install"))).toBeDefined());
    expect(calls.find((call) => call.url.endsWith("/email/install"))?.body).toEqual({
      agentId: ids.cmo,
      apiKey: "am_live_secret",
      address: "support@acme.com",
      allowDirectMessages: true,
      allowGroupChats: false,
      allowUnlinkedPeople: false,
    });
  });

  /** Nothing is sent to Slack's install, which would be three credentials this operator never typed. */
  it("does not touch the Slack install", async () => {
    const { calls } = await openDialog([{ method: "POST", path: /\/chat\/endpoints\/email\/install$/u, status: 200, body: endpoint({ provider: "email", providerAccountLabel: "support@acme.com" }) }]);
    await userEvent.click(await screen.findByRole("combobox", { name: /Who answers/u }));
    await userEvent.click(await screen.findByRole("option", { name: "Casey Morgan" }));
    await userEvent.type(await screen.findByLabelText("Inbox address"), "support@acme.com");
    await userEvent.type(screen.getByLabelText("AgentMail API key"), "am_live_secret");
    await userEvent.click(screen.getByRole("button", { name: "Add the channel" }));
    await waitFor(() => expect(calls.find((call) => call.url.endsWith("/email/install"))).toBeDefined());
    expect(calls.find((call) => call.url.endsWith("/slack/install"))).toBeUndefined();
  });
});
