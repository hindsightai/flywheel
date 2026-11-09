import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { heldRequestFacts, heldRequestTitle, type TaskComment, type TaskInteraction } from "@hindsight-os/shared";
import messages from "@/messages/en.json";
import { agent, api, comment, company, ids, interaction } from "@/test/fixtures";
import { mockFetch } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { heldTitle } from "@/lib/held-request";
import { InteractionCard } from "./interaction-card";

const base = api(`/companies/${ids.company}`);

/** The payload of WORKPR-46 on the local dev data, on 2026-11-06. The code is shortened. */
const CODE = 'import json\nfd = json.load(open("/mnt/files/mex/find.json"))\nres = fd["results"]\nprint("rows", len(res))';
const WORKPR_46 = {
  call: { agentId: ids.writer, ruleAct: "delete_outside", scopeKey: "function:x", versionHash: "64865f2e", connectionId: ids.project, invocationId: ids.task2, catalogEntryId: ids.task3, ruleChangedDecision: true },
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

function open(row: TaskInteraction, comments: TaskComment[] = []) {
  mockFetch([
    { path: `${base}/tasks/${ids.task1}/thread`, body: { items: comments.map((c) => ({ type: "comment", comment: c })) } },
    { path: `${base}/agents`, body: { items: [agent({ id: ids.writer, slug: "editor", name: "Editor" })] } },
  ]);
  renderWithProviders(<InteractionCard interaction={row} companyId={ids.company} />, { company: company() });
}

describe("a held tool call", () => {
  it("renders WORKPR-46 with a plain title, the agent's reason, why it waits, the answers and the code", async () => {
    open(held());
    expect(await screen.findByRole("heading", { name: "Editor wants to run code in Composio" })).toBeInTheDocument();
    expect(screen.queryByText(/Approve Composio remote workbench/u)).toBeNull();
    expect(await screen.findByText("Editor has not explained this request on the task yet.")).toBeInTheDocument();
    expect(screen.getByTestId("held-reason")).toHaveTextContent('With the call, Editor wrote: "Compare pages by clicks and read the window with the routine\'s exact page filter."');
    expect(screen.getByTestId("held-why")).toHaveTextContent('Your rule: "Ask me before you delete or overwrite anything outside Hindsight OS."');
    expect(screen.getByTestId("held-why")).toHaveTextContent("This tool can run any code. Code can delete or overwrite data, so the rule holds every call of this tool.");
    expect(screen.getByTestId("held-answer")).toHaveTextContent("Approve: Editor runs this call one time, with the values below. The rule asks you again before the next call.");
    expect(screen.getByTestId("held-answer")).toHaveTextContent("Decline: the call does not run. Editor is told, and this task closes.");
    expect(screen.getByTestId("held-chip")).toHaveTextContent("Can run any code");
    expect(screen.getByTestId("held-code").textContent).toBe(CODE);
    // A code runner is not said to be beyond undo, and it does not say it deletes.
    expect(screen.queryByText("A delete or an overwrite cannot be undone.")).toBeNull();
    expect(screen.queryByText("Deletes")).toBeNull();
    // Nothing important hides behind a disclosure.
    expect(screen.queryByText("Details")).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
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
    expect(screen.getByTestId("held-why")).toHaveTextContent("This tool can delete or overwrite data, so the rule holds every call of this tool.");
  });

  it("says a first use and that a yes stops the team asking", async () => {
    open(held({ ...WORKPR_46, detail: "The rule says: Ask me the first time the team does a new kind of outside act.", call: { ...WORKPR_46.call, ruleAct: "new_kind_of_act" }, subject: { ...WORKPR_46.subject, toolName: "composio__X", label: "Gmail: send email", riskLevel: "write", argumentsPreview: [] } }));
    expect(await screen.findByRole("heading", { name: "Editor wants to send email in Gmail" })).toBeInTheDocument();
    expect(screen.getByTestId("held-why")).toHaveTextContent("This is the first time the team uses this tool, so the rule asks you once.");
    expect(screen.getByTestId("held-answer")).toHaveTextContent("After this, the team uses this tool without asking you.");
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

describe("a held hire", () => {
  const hire = {
    title: "Approve hiring Ana",
    detail: "The plan needs a second writer.\n\nThe rule says: Ask me before you hire.",
    effect: { kind: "hire_agent", agentId: ids.task2 },
    subject: { kind: "hire", name: "Ana", role: "general", title: "Writer", charter: "Ana writes the articles." },
    closesTask: true,
  };

  it("says who wants whom, why, why it waits, and what each answer does", async () => {
    open(held(hire));
    expect(await screen.findByRole("heading", { name: "Editor wants to hire Ana as Writer" })).toBeInTheDocument();
    expect(screen.getByTestId("held-reason")).toHaveTextContent('With the hire, Editor wrote: "The plan needs a second writer."');
    expect(screen.getByTestId("held-why")).toHaveTextContent('Your rule: "Ask me before you hire."');
    expect(screen.getByTestId("held-answer")).toHaveTextContent("Approve: Ana joins the team and starts work at once.");
    expect(screen.getByTestId("held-answer")).toHaveTextContent("Decline: Ana is not hired. Editor is told, and this task closes.");
    expect(screen.getByText("Ana writes the articles.")).toBeInTheDocument();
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
      { ...WORKPR_46, subject: { ...WORKPR_46.subject, toolName: "notion__delete_page", connectionName: "Notion", argumentsPreview: [] } },
      { title: "x", effect: { kind: "hire_agent", agentId: ids.task2 }, subject: { kind: "hire", name: "Ana", role: "general", title: "Writer", charter: "" } },
    ];
    for (const payload of payloads) {
      const facts = heldRequestFacts(payload)!;
      expect(heldTitle(t, facts, "Editor")).toBe(heldRequestTitle(facts, "Editor"));
      expect(heldTitle(t, facts, null)).toBe(heldRequestTitle(facts, null));
    }
  });
});
