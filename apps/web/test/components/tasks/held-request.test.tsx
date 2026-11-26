import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { heldRequestFacts, heldRequestTitle, type TaskComment, type TaskInteraction } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { agent, api, comment, company, ids, interaction, me } from "@test/fixtures";
import { mockFetch, type MockRoute, type RecordedCall } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { heldTitle } from "@/lib/held-request";
import { businessFunction, functionIds, rule, team } from "@/components/teams/test-fixtures";
import { InteractionCard } from "../../../src/components/tasks/interaction-card";

const base = api(`/companies/${ids.company}`);

/** The payload of WORKPR-46 on the local dev data, on 2026-11-06. The code is shortened. */
const CODE = 'import json\nfd = json.load(open("/mnt/files/mex/find.json"))\nres = fd["results"]\nprint("rows", len(res))';
const WORKPR_46 = {
  call: { agentId: ids.writer, ruleAct: "delete_outside", scopeKey: "function:x", versionHash: "64865f2e", connectionId: ids.project, invocationId: ids.task2, catalogEntryId: ids.task3, ruleChangedDecision: true, canAllow: true, allowRuleCount: 1, allowToolCount: 1 },
  title: "Approve Composio remote workbench for Marketing team",
  detail: "The rule says: Ask me before you delete or overwrite anything outside Hindsight OS.",
  effect: { kind: "run_tool_call", toolActionRequestId: ids.relation },
  ruleId: ids.relation,
  subject: {
    kind: "tool_call",
    toolName: "composio__COMPOSIO_REMOTE_WORKBENCH",
    riskLevel: "destructive",
    connectionName: "Composio",
    argumentsPreview: [
      { key: "thought", value: "Compare pages by clicks and read the window with the routine's exact page filter." },
      { key: "session_id", value: "none" },
      { key: "code_to_execute", value: CODE },
    ],
  },
  closesTask: true,
};

const held = (payload: Record<string, unknown> = WORKPR_46): TaskInteraction => interaction({ kind: "approve", title: String(payload.title), payload, requestedByAgentId: ids.writer });

function open(row: TaskInteraction, comments: TaskComment[] = [], more: MockRoute[] = []): RecordedCall[] {
  // A route of the test comes first, so it can replace a default one, such as the person's role.
  const calls = mockFetch([
    ...more,
    { path: `${base}/tasks/${ids.task1}/thread`, body: { items: comments.map((c) => ({ type: "comment", comment: c })) } },
    { path: `${base}/agents`, body: { items: [agent({ id: ids.writer, slug: "editor", name: "Editor" })] } },
    { path: api("/me"), body: me() },
    { method: "POST", path: `${base}/interactions/${ids.interaction}/accept`, body: () => ({ ...row, status: "accepted" }) },
  ]);
  renderWithProviders(<InteractionCard interaction={row} companyId={ids.company} />, { company: company() });
  return calls;
}

/** The rule that held WORKPR-46, as the server reads it now, with its function and its team. */
const ruleRoutes = (text: string, source: "guardrail" | "person" = "guardrail"): MockRoute[] => [
  { path: `${base}/rules/${ids.relation}/history`, body: { items: [rule({ id: ids.relation, text, act: "delete_outside", source })] } },
  { path: `${base}/business-functions`, body: { items: [businessFunction()] } },
  { path: `${base}/teams`, body: { items: [team()] } },
];

describe("a held tool call", () => {
  it("renders WORKPR-46 with a plain title, the agent's reason, why it waits, the answers and the code", async () => {
    open(held());
    expect(await screen.findByRole("heading", { name: "Editor wants to run code in Composio" })).toBeInTheDocument();
    expect(screen.queryByText(/Approve Composio remote workbench/u)).toBeNull();
    expect(await screen.findByText("Editor has not explained this request on the task yet.")).toBeInTheDocument();
    expect(screen.getByTestId("held-reason")).toHaveTextContent('With the call, Editor wrote: "Compare pages by clicks and read the window with the routine\'s exact page filter."');
    // The kind of rule first, then the rule in the person's words, then why this call matched it.
    expect(screen.getByTestId("held-rule-words")).toHaveTextContent('A rule holds every call of a tool that can delete or overwrite data. It says: "Ask me before you delete or overwrite anything outside Hindsight OS."');
    expect(screen.getByTestId("held-rule-words").nextElementSibling).toHaveTextContent("This tool can run any code. Code can delete or overwrite data.");
    expect(screen.getByTestId("held-answer")).toHaveTextContent("Approve once: Editor runs this call one time, with the values below. The rule asks you again before the next call.");
    expect(screen.getByTestId("held-answer")).toHaveTextContent("Approve and stop asking: Editor runs this call. Hindsight OS adds a rule that lets the team run code in Composio without asking. You can remove it in the team's rules.");
    expect(screen.getByTestId("held-answer")).toHaveTextContent("Decline: the call does not run. Editor is told, and this task closes.");
    expect(screen.getByTestId("held-chip")).toHaveTextContent("Can run any code");
    expect(screen.getByTestId("held-code").textContent).toBe(CODE);
    // A code runner is not said to be beyond undo, and it does not say it deletes.
    expect(screen.queryByText("A delete or an overwrite cannot be undone.")).toBeNull();
    expect(screen.queryByText("Deletes")).toBeNull();
    // Nothing important hides behind a disclosure.
    expect(screen.queryByText("Details")).toBeNull();
    expect(screen.getByRole("button", { name: "Approve once" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve and stop asking for this tool" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
    // The answer that allows the tool stops the rule asking for this tool, so the card offers no drop of the whole rule.
    expect(screen.queryByRole("button", { name: /^Stop asking for this/u })).toBeNull();
  });

  /** Part E3: a hold the person trusts offers to stop asking on the card too. The allow stays in its own answer. */
  it("shows the offer of a trusted hold, and leaves the allow to Approve and stop asking for this tool", async () => {
    const tool = { applicationKey: "composio", connectionId: ids.connection, toolName: "COMPOSIO_REMOTE_WORKBENCH" };
    const trusted = rule({ id: ids.relation, text: "Ask me before you delete or overwrite anything outside Hindsight OS.", act: "delete_outside", cleanInARow: 6, offers: [{ kind: "allow_tool", tool, text: "The team may run code in Composio without asking." }, { kind: "stop" }] });
    open(held(), [], [{ path: `${base}/rules/${ids.relation}/history`, body: { items: [trusted] } }]);
    const offer = await screen.findByTestId("rule-offer");
    expect(offer).toHaveTextContent("Approved 6 in a row with no change.");
    expect(within(offer).getByRole("button", { name: "Stop asking for this" })).toBeInTheDocument();
    expect(within(offer).queryByRole("button", { name: "Allow this tool" })).toBeNull();
    expect(screen.getByRole("button", { name: "Approve and stop asking for this tool" })).toBeInTheDocument();
  });

  it("sends allowTool on Approve and stop asking for this tool", async () => {
    const calls = open(held());
    await userEvent.click(await screen.findByRole("button", { name: "Approve and stop asking for this tool" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/accept"))?.body).toEqual({ allowTool: true }));
  });

  it("sends a plain yes on Approve once", async () => {
    const calls = open(held());
    await userEvent.click(await screen.findByRole("button", { name: "Approve once" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/accept"))?.body).toEqual({}));
  });

  it("links to the rule on the team's rules screen", async () => {
    open(held(), [], ruleRoutes("Ask me before you delete or overwrite anything outside Hindsight OS."));
    expect(await screen.findByRole("link", { name: "See the rule" })).toHaveAttribute("href", `/c/acme/teams/video-production/settings/rules#rule-${ids.relation}`);
    expect(screen.queryByTestId("held-permission-as-hold")).toBeNull();
  });

  it("says Your rule for a rule the person wrote, and A rule for a standard guardrail", async () => {
    open(held(), [], ruleRoutes("Ask me before you delete or overwrite anything outside Hindsight OS.", "person"));
    await waitFor(() => expect(screen.getByTestId("held-rule-words")).toHaveTextContent(/^Your rule holds every call/u));
  });

  it("offers no allow on an old request that does not say whether a yes can allow the tool", async () => {
    const { canAllow: _canAllow, allowRuleCount: _rules, allowToolCount: _tools, ...oldCall } = WORKPR_46.call;
    open(held({ ...WORKPR_46, call: oldCall }));
    expect(await screen.findByRole("button", { name: "Approve once" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and stop asking for this tool" })).toBeNull();
  });

  it("offers no allow when the server says a yes cannot allow the tool", async () => {
    open(held({ ...WORKPR_46, call: { ...WORKPR_46.call, canAllow: false, allowRuleCount: 0, allowToolCount: 0 } }));
    expect(await screen.findByRole("button", { name: "Approve once" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and stop asking for this tool" })).toBeNull();
  });

  it("offers to allow every tool of the connection on a call whose tools the server cannot read, and sends allowConnection", async () => {
    const unreadable = { ...WORKPR_46, call: { ...WORKPR_46.call, canAllow: false, allowRuleCount: 0, allowToolCount: 0, canAllowConnection: true, allowConnectionRuleCount: 1 }, subject: { ...WORKPR_46.subject, toolName: "composio__COMPOSIO_MULTI_EXECUTE_TOOL", argumentsPreview: [] } };
    const calls = open(held(unreadable));
    expect(await screen.findByTestId("held-allow")).toHaveTextContent("Hindsight OS adds a rule that lets the team use every tool of Composio without asking. You can remove it in the team's rules.");
    expect(screen.queryByRole("button", { name: "Approve and stop asking for this tool" })).toBeNull();
    // The first click writes nothing. It asks once, and names the connection and what the rule lets run.
    await userEvent.click(screen.getByRole("button", { name: "Approve and allow every tool of this connection" }));
    const question = "This rule lets every tool of Composio run without asking, including tools that write, delete or run code.";
    expect(screen.getByRole("group", { name: question })).toBeInTheDocument();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    // Keep asking closes the question and writes nothing.
    await userEvent.click(screen.getByRole("button", { name: "Keep asking" }));
    expect(screen.queryByRole("group", { name: question })).toBeNull();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    // Allow every tool writes the rule with the yes.
    await userEvent.click(screen.getByRole("button", { name: "Approve and allow every tool of this connection" }));
    await userEvent.click(screen.getByRole("button", { name: "Allow every tool" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/accept"))?.body).toEqual({ allowConnection: true }));
  });

  it("says that a call that runs two tools adds two rules", async () => {
    open(held({ ...WORKPR_46, call: { ...WORKPR_46.call, allowRuleCount: 2, allowToolCount: 2 }, subject: { ...WORKPR_46.subject, toolName: "composio__COMPOSIO_MULTI_EXECUTE_TOOL", argumentsPreview: [] } }));
    expect(await screen.findByTestId("held-allow")).toHaveTextContent("Hindsight OS adds 2 rules: one for each tool. Each rule lets the team use its tool without asking. You can remove them in the team's rules.");
  });

  it("says that a team with two functions gets a rule in each function", async () => {
    open(held({ ...WORKPR_46, call: { ...WORKPR_46.call, scopeKey: "team:x", allowRuleCount: 2, allowToolCount: 1 } }));
    expect(await screen.findByTestId("held-allow")).toHaveTextContent("Hindsight OS adds 2 rules, one for each function of the team. They let the team run code in Composio without asking. You can remove them in the team's rules.");
  });

  it("says that a call of no team adds a rule for every team, and links to the organization's rules", async () => {
    open(held({ ...WORKPR_46, call: { ...WORKPR_46.call, scopeKey: null } }));
    expect(await screen.findByTestId("held-allow")).toHaveTextContent("The rule is for every team. You can remove it in the organization's rules.");
    expect(screen.getByRole("link", { name: "Open the organization's rules" })).toHaveAttribute("href", "/c/acme/settings#rules");
  });

  it("says when the rule reads as a permission but is saved as a hold, and links to fix it", async () => {
    const text = "The team may run code in Composio that is read-only.";
    open(held({ ...WORKPR_46, detail: `The rule says: ${text}` }), [], ruleRoutes(text));
    const warning = await screen.findByTestId("held-permission-as-hold");
    expect(warning).toHaveTextContent("This rule reads as a permission, but it is saved as a hold. That is why you are asked.");
    expect(await screen.findByRole("link", { name: "Fix the rule" })).toHaveAttribute("href", `/c/acme/teams/video-production/settings/rules#rule-${ids.relation}`);
  });

  it("offers no allow when a tool setting asks about the call too, and says where to change it", async () => {
    open(held({ ...WORKPR_46, call: { ...WORKPR_46.call, ruleChangedDecision: false } }));
    expect(await screen.findByTestId("held-answer")).toHaveTextContent("A tool setting asks first.");
    expect(screen.getByRole("link", { name: "Change it in Tools" })).toHaveAttribute("href", "/c/acme/settings/tools");
    expect(screen.queryByRole("button", { name: "Approve and stop asking for this tool" })).toBeNull();
    expect(screen.queryByTestId("held-allow")).toBeNull();
    expect(screen.getByRole("button", { name: "Approve once" })).toBeInTheDocument();
  });

  it("offers no allow when only a tool setting asks, and names no rule", async () => {
    open(held({ ...WORKPR_46, detail: "Composio remote workbench needs your approval before it runs.", ruleId: undefined, call: { ...WORKPR_46.call, ruleAct: null, ruleChangedDecision: false } }));
    expect(await screen.findByTestId("held-why")).toHaveTextContent("A tool setting asks for your approval before this tool runs.");
    expect(screen.queryByTestId("held-rule-words")).toBeNull();
    expect(screen.getByRole("link", { name: "Change it in Tools" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and stop asking for this tool" })).toBeNull();
  });

  it("shows the agent's comment on the task first, as its explanation", async () => {
    const explained = comment({ author: { kind: "agent", id: ids.writer }, body: "I want to check last week's search clicks. The script only reads data.", createdAt: "2030-01-01T00:00:00.000Z" });
    open(held(), [explained]);
    expect(await screen.findByText("I want to check last week's search clicks. The script only reads data.")).toBeInTheDocument();
    expect(screen.getByText("Editor wrote this on the task.")).toBeInTheDocument();
    expect(screen.queryByTestId("held-no-explanation")).toBeNull();
    const card = screen.getByTestId("held-explanation");
    expect(card.compareDocumentPosition(screen.getByTestId("held-why")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("ignores a comment by someone else, or one written before the request", async () => {
    const early = comment({ author: { kind: "agent", id: ids.writer }, body: "An older note.", createdAt: "2020-01-01T00:00:00.000Z" });
    const person = comment({ id: ids.task2, author: { kind: "user", id: ids.operator }, body: "A person's note.", createdAt: "2030-01-01T00:00:00.000Z" });
    open(held(), [early, person]);
    expect(await screen.findByTestId("held-no-explanation")).toBeInTheDocument();
  });

  it("says a destructive tool can delete or overwrite, and that it cannot be undone", async () => {
    open(held({ ...WORKPR_46, subject: { ...WORKPR_46.subject, toolName: "notion__delete_page", connectionName: "Notion", argumentsPreview: [{ key: "page_id", value: "abc" }] } }));
    expect(await screen.findByRole("heading", { name: 'Editor wants to use "Delete page" in Notion' })).toBeInTheDocument();
    expect(screen.getByTestId("held-chip")).toHaveTextContent("Can delete or overwrite");
    expect(screen.getByText("A delete or an overwrite cannot be undone.")).toBeInTheDocument();
    expect(screen.getByTestId("held-why")).toHaveTextContent("This tool can delete or overwrite data.");
    expect(screen.getByTestId("held-answer")).toHaveTextContent('Hindsight OS adds a rule that lets the team use "Delete page" in Notion without asking.');
  });

  it("says a first use and that a yes stops the team asking", async () => {
    open(held({ ...WORKPR_46, detail: "The rule says: Ask me the first time the team does a new kind of outside act.", call: { ...WORKPR_46.call, ruleAct: "new_kind_of_act" }, subject: { ...WORKPR_46.subject, toolName: "composio__X", label: "Gmail: send email", riskLevel: "write", argumentsPreview: [] } }));
    expect(await screen.findByRole("heading", { name: "Editor wants to send email in Gmail" })).toBeInTheDocument();
    expect(screen.getByTestId("held-why")).toHaveTextContent("A rule asks you the first time the team uses each tool.");
    expect(screen.getByTestId("held-why")).toHaveTextContent("This is the first time the team uses this tool, so the rule asks you once.");
    expect(screen.getByTestId("held-answer")).toHaveTextContent("Approve: Editor runs this call one time, with the values below. After this, the team uses this tool without asking you.");
    // The yes already stops the asking, so the card offers no second answer that does the same.
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and stop asking for this tool" })).toBeNull();
    expect(screen.getByTestId("held-chip")).toHaveTextContent("Changes data");
  });

  it("folds a long value and says when the request kept only the first characters", async () => {
    const cut = "x".repeat(500);
    open(held({ ...WORKPR_46, subject: { ...WORKPR_46.subject, argumentsPreview: [{ key: "query", value: cut }] } }));
    const button = await screen.findByRole("button", { name: "Show all" });
    expect(screen.queryByText(/kept only the first 500 characters/u)).toBeNull();
    await userEvent.click(button);
    await waitFor(() => expect(screen.getByText("The request kept only the first 500 characters. The call sends the full text.")).toBeInTheDocument());
  });
});

/** A call that the tool's setting held: Ask me first, by the default of a tool that deletes. No rule held it. */
const ASKED = {
  title: "Editor wants to delete page in Notion",
  detail: "Notion: delete page needs your approval before it runs.",
  effect: { kind: "run_tool_call", toolActionRequestId: ids.relation },
  subject: { kind: "tool_call", toolName: "notion__delete_page", label: "Notion: delete page", riskLevel: "destructive", connectionName: "Notion", argumentsPreview: [{ key: "page_id", value: "p-1" }] },
  call: {
    agentId: ids.writer,
    ruleAct: null,
    scopeKey: `function:${functionIds.shorts}`,
    scopeFunctionIds: [functionIds.shorts],
    versionHash: "64865f2e",
    connectionId: ids.project,
    invocationId: ids.task2,
    catalogEntryId: ids.task3,
    ruleChangedDecision: false,
    permission: { permission: "ask", source: "default", effect: "delete" },
    canAllow: true,
    allowRuleCount: 1,
    allowToolCount: 1,
  },
  closesTask: true,
};
const asked = (call: Record<string, unknown> = {}) => held({ ...ASKED, call: { ...ASKED.call, ...call } });
const teamRoutes: MockRoute[] = [
  { path: `${base}/business-functions`, body: { items: [businessFunction()] } },
  { path: `${base}/teams`, body: { items: [team()] } },
];
const asOperator: MockRoute = { path: api("/me"), body: { ...me(), memberships: [{ ...me().memberships[0]!, role: "operator" }] } };

describe("a call that the tool's setting held", () => {
  it("names the setting, says it is the default, and links to the team's Tools page", async () => {
    open(asked(), [], teamRoutes);
    expect(await screen.findByRole("heading", { name: "Editor wants to delete page in Notion" })).toBeInTheDocument();
    const why = screen.getByTestId("held-why");
    expect(why).toHaveTextContent('Ask me first is set for "delete page" in Notion.');
    expect(why).toHaveTextContent("This is the default for a tool that can delete or change data.");
    expect(await within(why).findByRole("link", { name: "Change it in Tools" })).toHaveAttribute("href", "/c/acme/teams/video-production/settings/tools");
    expect(screen.queryByTestId("held-rule-words")).toBeNull();
    expect(why).not.toHaveTextContent("A tool setting asks");
  });

  it("says the default of a tool that spends or publishes, and says You set this for the person's setting", async () => {
    open(asked({ permission: { permission: "ask", source: "default", effect: "spend" } }), [], teamRoutes);
    expect(await screen.findByTestId("held-why")).toHaveTextContent("This is the default for a tool that spends money.");
  });

  it("says that the person set it", async () => {
    open(asked({ permission: { permission: "ask", source: "person" } }), [], teamRoutes);
    const why = await screen.findByTestId("held-why");
    expect(why).toHaveTextContent("You set this.");
    expect(why).not.toHaveTextContent("default");
  });

  it("says that Hindsight OS set it from an old rule, and does not say the person set it", async () => {
    open(asked({ permission: { permission: "ask", source: "migration" } }), [], teamRoutes);
    const why = await screen.findByTestId("held-why");
    expect(why).toHaveTextContent("Hindsight OS set this from an old rule.");
    expect(why).not.toHaveTextContent("You set this.");
    expect(why).not.toHaveTextContent("default");
  });

  it("says what Approve and allow this tool does, and offers Decline, Approve and allow this tool and Approve once", async () => {
    const calls = open(asked(), [], teamRoutes);
    expect(await screen.findByTestId("held-allow")).toHaveTextContent('Approve and allow this tool: the call runs. "delete page" is set to Allow for Video Production. You can change it in Tools.');
    expect(screen.getByTestId("held-answer")).toHaveTextContent("Approve once: Editor runs this call one time, with the values below.");
    expect(screen.getByTestId("held-answer")).not.toHaveTextContent("The rule asks you again");
    const buttons = within(screen.getByTestId("form-actions")).getAllByRole("button").map((button) => button.textContent);
    expect(buttons).toEqual(["Decline", "Approve and allow this tool", "Approve once"]);
    await userEvent.click(screen.getByRole("button", { name: "Approve and allow this tool" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url.endsWith("/accept"))?.body).toEqual({ allowTool: true }));
  });

  it("offers no allow to a person whose role cannot change Tools", async () => {
    open(asked(), [], [asOperator, ...teamRoutes]);
    expect(await screen.findByRole("button", { name: "Approve once" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("held-why")).toHaveTextContent('Ask me first is set for "delete page" in Notion.'));
    expect(screen.queryByRole("button", { name: "Approve and allow this tool" })).toBeNull();
    expect(screen.queryByTestId("held-allow")).toBeNull();
  });

  it("offers no allow on a call of no team, where the server would write no row", async () => {
    open(asked({ scopeKey: null, scopeFunctionIds: [], canAllow: false, allowRuleCount: 0, allowToolCount: 0 }), [], teamRoutes);
    expect(await screen.findByRole("button", { name: "Approve once" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and allow this tool" })).toBeNull();
    expect(screen.queryByTestId("held-allow")).toBeNull();
    // A call of no team links to the organization's Tools page.
    expect(within(screen.getByTestId("held-why")).getByRole("link", { name: "Change it in Tools" })).toHaveAttribute("href", "/c/acme/settings/tools");
  });

  it("offers no allow when the setting of the call is not Ask me first", async () => {
    open(asked({ permission: { permission: "off", source: "person" } }), [], teamRoutes);
    expect(await screen.findByRole("button", { name: "Approve once" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and allow this tool" })).toBeNull();
  });

  it("keeps the words of a call that a rule held", async () => {
    open(held({ ...WORKPR_46, call: { ...WORKPR_46.call, ruleAct: "new_kind_of_act", ruleChangedDecision: true, allowRuleCount: 1, allowToolCount: 1 } }));
    expect(await screen.findByTestId("held-why")).toHaveTextContent("A rule asks you the first time the team uses each tool.");
    expect(screen.queryByText(/Ask me first is set for/u)).toBeNull();
  });

  it("keeps the old words of an old card that delete_outside held", async () => {
    open(held());
    expect(await screen.findByTestId("held-rule-words")).toHaveTextContent("A rule holds every call of a tool that can delete or overwrite data.");
    expect(screen.queryByText(/Ask me first is set for/u)).toBeNull();
    expect(await screen.findByRole("button", { name: "Approve and stop asking for this tool" })).toBeInTheDocument();
  });

  it("offers the old allow to no person whose role cannot change Tools", async () => {
    open(held(), [], [asOperator]);
    expect(await screen.findByRole("button", { name: "Approve once" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve and stop asking for this tool" })).toBeNull();
    expect(screen.queryByTestId("held-allow")).toBeNull();
  });
});

describe("a held hire", () => {
  const hire = {
    title: "Approve hiring Ana",
    detail: "The plan needs a second writer.\n\nThe rule says: Ask me before you hire.",
    effect: { kind: "hire_agent", agentId: ids.task2 },
    ruleId: ids.relation,
    subject: { kind: "hire", name: "Ana", role: "general", title: "Writer", charter: "Ana writes the articles." },
    closesTask: true,
  };

  it("says who wants whom, why, why it waits, and what each answer does", async () => {
    open(held(hire));
    expect(await screen.findByRole("heading", { name: "Editor wants to hire Ana as Writer" })).toBeInTheDocument();
    expect(screen.getByTestId("held-reason")).toHaveTextContent('With the hire, Editor wrote: "The plan needs a second writer."');
    expect(screen.getByTestId("held-why")).toHaveTextContent('A rule holds every hire by an agent. It says: "Ask me before you hire."');
    expect(screen.getByTestId("held-answer")).toHaveTextContent("Approve: Ana joins the team and starts work at once.");
    expect(screen.getByTestId("held-answer")).toHaveTextContent("Decline: Ana is not hired. Editor is told, and this task closes.");
    expect(screen.getByText("Ana writes the articles.")).toBeInTheDocument();
  });

  it("stops the rule from asking, from the card, after one confirm", async () => {
    const calls = open(held(hire), [], [
      { path: `${base}/rules/${ids.relation}/holding?requestId=${ids.interaction}`, body: { ruleId: ids.relation, scope: "function", functionName: "Example channel", teamName: "Video production", total: 1, here: 1, elsewhere: 0, cannotUndo: [] } },
      { method: "POST", path: `${base}/rules/${ids.relation}/stop-holding`, status: 200, body: rule({ id: ids.relation, text: "Ask me before you hire.", act: "hire_agent", status: "dropped" }) },
    ]);
    await userEvent.click(await screen.findByRole("button", { name: "Stop asking for this" }));
    expect(await screen.findByText("Stop asking for this in Example channel? This one goes ahead now too.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Stop asking" }));
    expect(await screen.findByText("From now on, the team does this without asking you.")).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith("/accept"))).toBe(false);
  });
});

describe("the title in words", () => {
  /** The server stores the title in words, and the web writes it from `en.json`. The two must not drift apart. */
  it("reads the same from en.json as the server writes it", () => {
    const held = messages.interactions.held as Record<string, unknown>;
    const t = (key: string, values: Record<string, string | number> = {}) => {
      const template = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], held) as string;
      return template.replace(/\{(\w+)\}/gu, (_, name: string) => String(values[name]));
    };
    const payloads = [
      WORKPR_46,
      { ...WORKPR_46, subject: { ...WORKPR_46.subject, label: "Gmail: send email", argumentsPreview: [] } },
      { ...WORKPR_46, subject: { ...WORKPR_46.subject, toolName: "hindsight_browser__browser_end", label: "Hindsight Browser: close a browser window", connectionName: "Hindsight Browser", argumentsPreview: [] } },
      { ...WORKPR_46, subject: { ...WORKPR_46.subject, toolName: "hindsight_browser__browser_end", label: "Hindsight Browser: browser end", connectionName: "Hindsight Browser", argumentsPreview: [] } },
      { ...WORKPR_46, subject: { ...WORKPR_46.subject, toolName: "notion__delete_page", connectionName: "Notion", argumentsPreview: [] } },
      { title: "x", effect: { kind: "hire_agent", agentId: ids.task2 }, subject: { kind: "hire", name: "Ana", role: "general", title: "Writer", charter: "" } },
    ];
    expect(heldTitle(t, heldRequestFacts(payloads[2]!)!, "Team lead")).toBe("Team lead wants to close a browser window in Hindsight Browser");
    expect(heldTitle(t, heldRequestFacts(payloads[3]!)!, "Team lead")).toBe('Team lead wants to use "browser end" in Hindsight Browser');
    for (const payload of payloads) {
      const facts = heldRequestFacts(payload)!;
      expect(heldTitle(t, facts, "Editor")).toBe(heldRequestTitle(facts, "Editor"));
      expect(heldTitle(t, facts, null)).toBe(heldRequestTitle(facts, null));
    }
  });
});
