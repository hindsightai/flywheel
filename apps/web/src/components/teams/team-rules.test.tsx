import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Rule } from "@hindsight-os/shared";
import { agent, api, company, ids, me, toolCatalogEntry, toolConnection } from "@/test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@/test/mock-fetch";
import { renderWithProviders } from "@/test/render";
import { queryKeys } from "@/lib/api/keys";
import { businessFunction, functionIds, rule, ruleIds, rulesOf, rulesPath, solution, sreFunction, teamRoutes } from "@/components/teams/test-fixtures";
import { TeamSettings } from "./team-settings";
import { TeamRules } from "./team-rules";

const rulesUrl = api(`/companies/${ids.company}/rules`);
const ruleUrl = (id: string, tail = "") => `${rulesUrl}/${id}${tail}`;

const fromEntry = rule({ id: ruleIds.entry, source: "entry", text: "Hold every video for my approval before it goes out.", createdBy: { kind: "system", id: "00000000-0000-0000-0000-000000000000" } });
const guardrail = rule({
  id: ruleIds.guardrail,
  businessFunctionId: null,
  source: "guardrail",
  text: "Ask me before you spend money or start a paid plan.",
  act: "spend",
  createdBy: { kind: "system", id: "00000000-0000-0000-0000-000000000000" },
});
const fromPerson = rule({ id: ruleIds.person, text: "Never name a competing memory product in a post.", act: null });
const proposal = rule({
  id: ruleIds.proposal,
  source: "proposed",
  status: "proposed",
  text: "When two functions want the same slot, my own function keeps it.",
  reason: "DevRel missed the 21 and 26 October slots while its requests waited.",
  act: null,
  createdBy: { kind: "agent", id: ids.cmo },
  createdAt: "2026-10-27T10:00:00.000Z",
});

const github = toolConnection({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b01", applicationId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b11", applicationKey: "github", name: "GitHub (team)" });
const composio = toolConnection({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b02", applicationId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b12", applicationKey: "composio", name: "Composio (writer)" });
const application = (id: string, key: string, name: string) => ({ id, companyId: ids.company, key, name, description: "", type: "mcp_http", status: "active", createdAt: "2026-10-17T09:12:00.000Z", updatedAt: "2026-10-17T09:12:00.000Z" });
const githubTools = [
  toolCatalogEntry({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8c01", connectionId: github.id, name: "github__merge_pr", toolName: "merge_pr", title: "Merge a pull request", riskLevel: "write" }),
  toolCatalogEntry({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8c02", connectionId: github.id, name: "github__delete_branch", toolName: "delete_branch", title: "Delete a branch", riskLevel: "destructive" }),
];
const composioTools = [
  toolCatalogEntry({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8c11", connectionId: composio.id, name: "composio__COMPOSIO_MULTI_EXECUTE_TOOL", toolName: "COMPOSIO_MULTI_EXECUTE_TOOL", title: null, riskLevel: "destructive" }),
  toolCatalogEntry({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8c12", connectionId: composio.id, name: "composio__COMPOSIO_SEARCH_TOOLS", toolName: "COMPOSIO_SEARCH_TOOLS", title: null, riskLevel: "read" }),
  toolCatalogEntry({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8c13", connectionId: composio.id, name: "composio__GMAIL_SEND_EMAIL", toolName: "GMAIL_SEND_EMAIL", title: null, riskLevel: "write" }),
];
/** The connected tools: two connections, their applications, the tools of each, and the toolkits Composio reaches. */
const toolRoutes: MockRoute[] = [
  { path: api(`/companies/${ids.company}/tool-connections`), body: { items: [github, composio] } },
  { path: api(`/companies/${ids.company}/tool-connections/${composio.id}/catalog`), body: { items: composioTools } },
  { path: api(`/companies/${ids.company}/tool-connections/${composio.id}/composio-toolkits`), body: { items: [{ prefix: "GMAIL_", name: "Gmail", connected: true }, { prefix: "GOOGLE_SEARCH_CONSOLE_", name: "Google Search Console", connected: true }] } },
  { path: api(`/companies/${ids.company}/tool-applications`), body: { items: [application(github.applicationId, "github", "GitHub"), application(composio.applicationId, "composio", "Composio")] } },
  { path: api(`/companies/${ids.company}/tool-connections/${github.id}/catalog`), body: { items: githubTools } },
];

/** The rules routes on their own, with a store the writes change, so a refresh shows what the server holds now. */
function ruleRoutes(start: Rule[], extra: MockRoute[] = []): MockRoute[] {
  let store = [...start];
  const replace = (id: string, next: Rule) => {
    store = store.map((candidate) => (candidate.id === id ? next : candidate));
    return next;
  };
  return [
    ...extra,
    { path: rulesPath, body: (_: unknown, url: string) => ({ items: rulesOf(store, url) }) },
    {
      method: "POST",
      path: rulesUrl,
      body: (body: { text: string; businessFunctionId: string | null; act: Rule["act"]; effect?: Rule["effect"]; tool?: Rule["tool"] }) => {
        const created = rule({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a99", text: body.text, businessFunctionId: body.businessFunctionId, act: body.act, effect: body.effect ?? "hold", tool: body.tool ?? null });
        store = [...store, created];
        return created;
      },
    },
    {
      method: "PATCH",
      path: new RegExp(`^${rulesUrl}/[0-9a-f-]+$`),
      body: (body: Partial<Pick<Rule, "text" | "setting" | "act" | "effect" | "tool">>, url: string) => {
        const id = url.split("/").pop()!;
        const old = store.find((candidate) => candidate.id === id)!;
        return replace(id, {
          ...old,
          id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a98",
          text: body.text ?? old.text,
          setting: body.setting === undefined ? old.setting : body.setting,
          act: body.act === undefined ? old.act : body.act,
          effect: body.effect ?? old.effect,
          tool: body.tool === undefined ? old.tool : body.tool,
          offers: [],
        });
      },
    },
    {
      method: "POST",
      path: new RegExp(`^${rulesUrl}/[0-9a-f-]+/drop$`),
      status: 200,
      body: (_: unknown, url: string) => {
        const id = url.split("/").at(-2)!;
        const dropped = { ...store.find((candidate) => candidate.id === id)!, status: "dropped" as const };
        store = store.filter((candidate) => candidate.id !== id);
        return dropped;
      },
    },
    {
      method: "POST",
      path: new RegExp(`^${rulesUrl}/[0-9a-f-]+/accept$`),
      status: 200,
      body: (_: unknown, url: string) => {
        const id = url.split("/").at(-2)!;
        return replace(id, { ...store.find((candidate) => candidate.id === id)!, id: ruleIds.accepted, status: "active", createdBy: { kind: "user", id: ids.operator } });
      },
    },
    {
      method: "POST",
      path: new RegExp(`^${rulesUrl}/[0-9a-f-]+/decline-offer$`),
      status: 200,
      body: (_: unknown, url: string) => {
        const id = url.split("/").at(-2)!;
        return replace(id, { ...store.find((candidate) => candidate.id === id)!, offers: [] });
      },
    },
    { path: api("/me"), body: me() },
    { path: api(`/companies/${ids.company}/agents`), body: { items: [agent()] } },
    { path: api("/solutions/run-a-youtube-channel"), body: solution() },
  ];
}

const renderRules = (start: Rule[], functions = [businessFunction()], extra: MockRoute[] = []) => {
  const calls = mockFetch(ruleRoutes(start, extra));
  renderWithProviders(<TeamRules functions={functions} />, { company: company() });
  return calls;
};

// A controlled textarea holds its value as text in jsdom, so the sentence is looked for in the paragraph only.
const rowOf = async (text: string) => (await screen.findByText(text, { selector: "p" })).closest("[data-testid='rule']") as HTMLElement;

describe("TeamRules", () => {
  it("gives each row its anchor, and marks the row a held request links to", async () => {
    window.location.hash = `#rule-${ruleIds.entry}`;
    renderRules([fromEntry, fromPerson]);
    const linked = await rowOf("Hold every video for my approval before it goes out.");
    expect(linked).toHaveAttribute("id", `rule-${ruleIds.entry}`);
    await waitFor(() => expect(linked).toHaveAttribute("data-linked", "true"));
    expect(await rowOf("Never name a competing memory product in a post.")).not.toHaveAttribute("data-linked");
    window.location.hash = "";
  });

  it("lists the rules on the team settings page, each with where it came from", async () => {
    mockFetch([{ path: api("/me"), body: me() }, ...teamRoutes({ rules: [fromEntry, guardrail, fromPerson] })]);
    renderWithProviders(<TeamSettings teamSlug="video-production" section="rules" />, { company: company() });
    const block = await screen.findByTestId("team-rules");
    expect(within(block).getByRole("heading", { name: "Rules" })).toBeInTheDocument();
    expect(await within(block).findByText("Never name a competing memory product in a post.")).toBeInTheDocument();
    // The team's own rules. The guardrail holds for every team, so it shows read-only, with a link to change it.
    expect(within(block).getByText(/2 rules\. Only you add, change or remove a rule\./)).toBeInTheDocument();
    const entry = await rowOf("Hold every video for my approval before it goes out.");
    await waitFor(() => expect(entry).toHaveTextContent("From the catalog entry Run a YouTube channel, Oct 17, 2026."));
    const organization = await within(block).findByTestId("organization-rules");
    expect(organization).toHaveTextContent("1 rule from the organization also holds here");
    expect(organization).toHaveTextContent("Ask me before you spend money or start a paid plan.");
    expect(within(organization).getByRole("link", { name: "Change in organization settings" })).toHaveAttribute("href", "/c/acme/settings#rules");
    expect(await rowOf("Never name a competing memory product in a post.")).toHaveTextContent("From you, Oct 17, 2026.");
  });

  it("says the server holds an act it holds, and that the agents check every other", async () => {
    // Part C5b: the server holds no write to an outside tool by its act alone, so the agents check it.
    const outsideWrite = rule({ id: ruleIds.earlier, text: "Ask me before any write to the CRM.", act: "outside_tool_write" });
    const merge = rule({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8ae1", text: "Ask me before a pull request is merged.", act: "merge_pull_request" });
    const plan = rule({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8ae2", text: "Ask me before the team's plan is accepted.", act: "accept_plan" });
    renderRules([fromEntry, guardrail, fromPerson, outsideWrite, merge, plan]);
    expect(within(await rowOf("Hold every video for my approval before it goes out.")).getByText("Hindsight OS stops it until you approve")).toBeInTheDocument();
    expect(within(await rowOf("Ask me before a pull request is merged.")).getByText("Hindsight OS stops it until you approve")).toBeInTheDocument();
    expect(within(await rowOf("Ask me before the team's plan is accepted.")).getByText("Hindsight OS stops it until you approve")).toBeInTheDocument();
    expect(within(await rowOf("Ask me before any write to the CRM.")).getByText("The agents check this")).toBeInTheDocument();
    expect(within(await rowOf("Never name a competing memory product in a post.")).getByText("The agents check this")).toBeInTheDocument();
  });

  describe("what the server does with each rule", () => {
    const mergeAllowed = rule({
      id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b21",
      text: "The Editor may merge the pull request of an approved article.",
      act: null,
      effect: "allow",
      tool: { applicationKey: "github", connectionId: null, toolName: "merge_pr" },
    });
    const codeAllowed = rule({
      id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b22",
      text: "The team may run code in Composio that is read-only.",
      act: null,
      effect: "allow",
      tool: { applicationKey: "composio", connectionId: composio.id, toolName: "run code" },
    });

    it("says that Hindsight OS lets an allowed tool run, and names the tool and the connection", async () => {
      renderRules([mergeAllowed, codeAllowed], [businessFunction()], toolRoutes);
      const merge = await rowOf("The Editor may merge the pull request of an approved article.");
      expect(within(merge).getByText("Hindsight OS lets it run without asking")).toBeInTheDocument();
      expect(await within(merge).findByText("Tool: GitHub, merge_pr, on every connection")).toBeInTheDocument();
      const code = await rowOf("The team may run code in Composio that is read-only.");
      expect(await within(code).findByText("Tool: Composio, run code, on Composio (writer)")).toBeInTheDocument();
      expect(within(code).getByText("Hindsight OS cannot read code. The agents obey the rest of the sentence.")).toBeInTheDocument();
    });

    it("names an allow rule for every tool of an application", async () => {
      const everyTool = rule({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b23", text: "The team may use GitHub.", act: null, effect: "allow", tool: { applicationKey: "github", connectionId: github.id, toolName: null } });
      renderRules([everyTool], [businessFunction()], toolRoutes);
      expect(await within(await rowOf("The team may use GitHub.")).findByText("Tool: GitHub, every tool, on GitHub (team)")).toBeInTheDocument();
    });

    it("says the agents check a rule with no act", async () => {
      renderRules([fromPerson]);
      expect(within(await rowOf("Never name a competing memory product in a post.")).getByText("The agents check this")).toBeInTheDocument();
    });

    /** The run of 2026-11-16: an agent saved a permission as a hold on deletes, so each call waited on the person. */
    it("warns when a held rule reads as a permission, and offers to change it to allow", async () => {
      const permissionAsHold = rule({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b24", text: "The team may run code in Composio without asking first when the code only reads data.", act: "delete_outside" });
      renderRules([permissionAsHold, fromPerson], [businessFunction()], toolRoutes);
      const row = await rowOf("The team may run code in Composio without asking first when the code only reads data.");
      expect(within(row).getByText("This rule reads as a permission, but it is saved as a hold. Hindsight OS asks you before this act.")).toBeInTheDocument();
      fireEvent.click(within(row).getByRole("button", { name: "Change it to allow" }));
      expect(within(row).getByLabelText("The rule")).toBeInTheDocument();
      // A rule with no act holds nothing, so it shows no warning.
      expect(within(await rowOf("Never name a competing memory product in a post.")).queryByRole("button", { name: "Change it to allow" })).toBeNull();
    });

    it("shows no warning on a rule with no act that reads as a permission", async () => {
      renderRules([rule({ text: "The team may post twice a day.", act: null })]);
      const row = await rowOf("The team may post twice a day.");
      expect(within(row).getByText("The agents check this")).toBeInTheDocument();
      expect(within(row).queryByText(/reads as a permission/)).toBeNull();
    });
  });

  it("says which rule wins, and that the person can remove any rule", async () => {
    renderRules([fromPerson]);
    const block = await screen.findByTestId("team-rules");
    expect(block).toHaveTextContent("A rule that allows a tool wins over a rule that asks about a kind of act.");
    expect(block).toHaveTextContent("A tool setting that blocks or asks first wins over every rule.");
    expect(block).toHaveTextContent("You can remove any rule, including a standard guardrail.");
  });

  it("says a setting in words", async () => {
    renderRules([rule({ setting: { publishAfterHours: 12 } }), rule({ id: ruleIds.earlier, text: "Hold a sample.", setting: { sampleOneIn: 5 } })]);
    expect(await rowOf("Hold every video for my approval before it goes out.")).toHaveTextContent("If nobody answers in 12 hours, it goes out.");
    expect(await rowOf("Hold a sample.")).toHaveTextContent("One in 5 waits for you.");
  });

  it("adds a rule, and the list shows it", async () => {
    const calls = renderRules([fromPerson]);
    await screen.findByText("Never name a competing memory product in a post.");
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    await userEvent.click(screen.getByRole("radio", { name: "Ask me first" }));
    fireEvent.change(screen.getByLabelText("The act it holds"), { target: { value: "send_out_deliverable" } });
    fireEvent.change(screen.getByLabelText("The rule"), { target: { value: "Ask me before a video goes out on a Sunday." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await rowOf("Ask me before a video goes out on a Sunday.")).toHaveTextContent("Hindsight OS stops it until you approve");
    expect(calls.find((call) => call.method === "POST" && call.url === rulesUrl)?.body).toEqual({ text: "Ask me before a video goes out on a Sunday.", businessFunctionId: functionIds.shorts, effect: "hold", act: "send_out_deliverable" });
    expect(screen.queryByTestId("add-rule")).toBeNull();
  });

  describe("what the rule does, in the add and change forms", () => {
    const openAdd = async (start: Rule[] = [fromPerson]) => {
      const calls = renderRules(start, [businessFunction()], toolRoutes);
      fireEvent.click(await screen.findByRole("button", { name: "Add rule" }));
      return calls;
    };
    const saveButton = () => screen.getByRole("button", { name: "Save" });

    const sentence = () => screen.getByRole("textbox", { name: "The rule" }) as HTMLTextAreaElement;
    const pickTool = async (toolName: string) => {
      await userEvent.click(screen.getByRole("radio", { name: "Let the team do it" }));
      const connection = await screen.findByLabelText("The connection");
      await within(connection).findByRole("option", { name: "GitHub (team)" });
      fireEvent.change(connection, { target: { value: github.id } });
      const tool = screen.getByLabelText("The tool");
      await within(tool).findByRole("option", { name: "Merge a pull request" });
      fireEvent.change(tool, { target: { value: toolName } });
      return tool;
    };

    it("asks first what the rule does, as three cards with no choice made, and shows no other field yet", async () => {
      await openAdd();
      const group = screen.getByRole("radiogroup", { name: "What the rule does" });
      expect(within(group).getAllByRole("radio")).toHaveLength(3);
      const lines = {
        "Ask me first": "The team stops and asks you before it does this.",
        "Let the team do it": "A tool runs without asking you.",
        Guidance: "The agents read it and follow it. Nothing stops them.",
      };
      for (const [name, line] of Object.entries(lines)) {
        const radio = within(group).getByRole("radio", { name });
        expect(radio).toHaveAttribute("aria-checked", "false");
        expect(radio).toHaveAccessibleDescription(line);
      }
      // The person makes the choice first. The sentence and the fields come after it.
      expect(screen.queryByRole("textbox", { name: "The rule" })).toBeNull();
      expect(screen.queryByText("Write the rule.")).toBeNull();
      await userEvent.click(screen.getByRole("radio", { name: "Guidance" }));
      expect(group.compareDocumentPosition(sentence()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("selects a card with the keyboard", async () => {
      await openAdd();
      act(() => screen.getByRole("radio", { name: "Let the team do it" }).focus());
      await userEvent.keyboard(" ");
      expect(screen.getByRole("radio", { name: "Let the team do it" })).toHaveAttribute("aria-checked", "true");
    });

    it("shows the act for Ask me first, the connection for Let the team do it, and no field for Guidance", async () => {
      await openAdd();
      await userEvent.click(screen.getByRole("radio", { name: "Ask me first" }));
      expect(screen.getByLabelText("The act it holds")).toBeInTheDocument();
      expect(screen.queryByLabelText("The connection")).toBeNull();
      await userEvent.click(screen.getByRole("radio", { name: "Let the team do it" }));
      expect(screen.queryByLabelText("The act it holds")).toBeNull();
      expect(await screen.findByLabelText("The connection")).toBeInTheDocument();
      await userEvent.click(screen.getByRole("radio", { name: "Guidance" }));
      expect(screen.queryByLabelText("The act it holds")).toBeNull();
      expect(screen.queryByLabelText("The connection")).toBeNull();
      expect(screen.queryByLabelText("The tool")).toBeNull();
      expect(screen.queryByRole("combobox")).toBeNull();
    });

    it("writes the sentence from the act, and writes it again while the person has not typed in it", async () => {
      await openAdd();
      await userEvent.click(screen.getByRole("radio", { name: "Ask me first" }));
      expect(sentence()).toHaveValue("");
      fireEvent.change(screen.getByLabelText("The act it holds"), { target: { value: "send_out_deliverable" } });
      expect(sentence()).toHaveValue("Ask me before a deliverable that goes out.");
      expect(screen.getByText("Hindsight OS wrote this from your choice. You can change it.")).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText("The act it holds"), { target: { value: "merge_pull_request" } });
      expect(sentence()).toHaveValue("Ask me before a merge of a pull request.");
      // Guidance is the sentence alone, so it starts empty.
      await userEvent.click(screen.getByRole("radio", { name: "Guidance" }));
      expect(sentence()).toHaveValue("");
    });

    it("writes the sentence from the tool and the connection", async () => {
      await openAdd();
      const tool = await pickTool("merge_pr");
      expect(sentence()).toHaveValue("The team may use Merge a pull request on GitHub (team) without asking.");
      fireEvent.change(tool, { target: { value: "*" } });
      expect(sentence()).toHaveValue("The team may use every tool of GitHub (team) without asking.");
    });

    it("never writes over a sentence the person typed, even an empty one", async () => {
      await openAdd();
      await userEvent.click(screen.getByRole("radio", { name: "Ask me first" }));
      fireEvent.change(screen.getByLabelText("The act it holds"), { target: { value: "send_out_deliverable" } });
      fireEvent.change(sentence(), { target: { value: "Ask me before a video goes out." } });
      fireEvent.change(screen.getByLabelText("The act it holds"), { target: { value: "merge_pull_request" } });
      expect(sentence()).toHaveValue("Ask me before a video goes out.");
      expect(screen.queryByText(/wrote this from your choice/)).toBeNull();
      fireEvent.change(sentence(), { target: { value: "" } });
      fireEvent.change(screen.getByLabelText("The act it holds"), { target: { value: "send_out_deliverable" } });
      expect(sentence()).toHaveValue("");
    });

    it("never writes over the sentence of a rule in the change form", async () => {
      renderRules([fromEntry], [businessFunction()], toolRoutes);
      const row = await rowOf("Hold every video for my approval before it goes out.");
      fireEvent.click(within(row).getByRole("button", { name: /^Change the rule/ }));
      fireEvent.change(within(row).getByLabelText("The act it holds"), { target: { value: "merge_pull_request" } });
      expect(within(row).getByRole("textbox", { name: "The rule" })).toHaveValue("Hold every video for my approval before it goes out.");
      // The change form also puts what the rule does first.
      expect(within(row).getByRole("radiogroup", { name: "What the rule does" }).compareDocumentPosition(within(row).getByRole("textbox", { name: "The rule" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("allows one tool of a connection, and Save sends the tool", async () => {
      const calls = await openAdd();
      const tool = await pickTool("merge_pr");
      const names = within(tool).getAllByRole("option").map((option) => option.textContent);
      expect(names.at(-1)).toBe("Every tool of this connection");
      expect(names).toContain("Delete a branch");
      fireEvent.change(sentence(), { target: { value: "The Editor may merge the pull request of an approved article." } });
      fireEvent.click(saveButton());
      await waitFor(() =>
        expect(calls.find((call) => call.method === "POST" && call.url === rulesUrl)?.body).toEqual({
          text: "The Editor may merge the pull request of an approved article.",
          businessFunctionId: functionIds.shorts,
          effect: "allow",
          act: null,
          tool: { applicationKey: "github", connectionId: github.id, toolName: "merge_pr" },
        }),
      );
    });

    it("says how wide a rule for every tool of a connection is", async () => {
      const calls = await openAdd();
      await pickTool("*");
      expect(screen.getByText("This lets every tool of GitHub (team) run without asking, including tools that delete.")).toBeInTheDocument();
      fireEvent.click(saveButton());
      await waitFor(() =>
        expect(calls.find((call) => call.method === "POST" && call.url === rulesUrl)?.body).toEqual({
          text: "The team may use every tool of GitHub (team) without asking.",
          businessFunctionId: functionIds.shorts,
          effect: "allow",
          act: null,
          tool: { applicationKey: "github", connectionId: github.id, toolName: null },
        }),
      );
    });

    it("says to choose allow when the sentence gives permission and Ask me first is chosen", async () => {
      await openAdd();
      await userEvent.click(screen.getByRole("radio", { name: "Ask me first" }));
      fireEvent.change(sentence(), { target: { value: "The team may run code in Composio that is read-only." } });
      expect(screen.getByText('This sentence gives permission. Choose "Let the team do it".')).toBeInTheDocument();
      await userEvent.click(screen.getByRole("radio", { name: "Guidance" }));
      expect(screen.queryByText(/This sentence gives permission/)).toBeNull();
    });

    it("opens the change form with allow chosen from Change it to allow, and Save turns the hold into an allow", async () => {
      const permissionAsHold = rule({ text: "The team may merge its own pull requests.", act: "merge_pull_request", setting: null });
      const calls = renderRules([permissionAsHold], [businessFunction()], toolRoutes);
      const row = await rowOf("The team may merge its own pull requests.");
      fireEvent.click(within(row).getByRole("button", { name: "Change it to allow" }));
      expect(within(row).getByRole("radio", { name: "Let the team do it" })).toHaveAttribute("aria-checked", "true");
      const connection = await within(row).findByLabelText("The connection");
      await within(connection).findByRole("option", { name: "GitHub (team)" });
      fireEvent.change(connection, { target: { value: github.id } });
      const tool = within(row).getByLabelText("The tool");
      await within(tool).findByRole("option", { name: "Merge a pull request" });
      fireEvent.change(tool, { target: { value: "merge_pr" } });
      fireEvent.click(within(row).getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({
          text: "The team may merge its own pull requests.",
          reason: null,
          effect: "allow",
          act: null,
          setting: null,
          tool: { applicationKey: "github", connectionId: github.id, toolName: "merge_pr" },
        }),
      );
      expect(within(await rowOf("The team may merge its own pull requests.")).getByText("Hindsight OS lets it run without asking")).toBeInTheDocument();
    });

    it("opens the change form with the rule's own choice, and turns a held act into a rule for the agents", async () => {
      const calls = renderRules([fromEntry], [businessFunction()], toolRoutes);
      const row = await rowOf("Hold every video for my approval before it goes out.");
      fireEvent.click(within(row).getByRole("button", { name: /^Change the rule/ }));
      expect(within(row).getByRole("radio", { name: "Ask me first" })).toHaveAttribute("aria-checked", "true");
      expect(within(row).getByLabelText("The act it holds")).toHaveValue("send_out_deliverable");
      await userEvent.click(within(row).getByRole("radio", { name: "Guidance" }));
      fireEvent.click(within(row).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ text: "Hold every video for my approval before it goes out.", reason: null, effect: "hold", act: null, setting: null, tool: null }));
    });
  });

  describe("a Composio connection", () => {
    const pickComposio = async () => {
      await userEvent.click(screen.getByRole("radio", { name: "Let the team do it" }));
      const connection = await screen.findByLabelText("The connection");
      await within(connection).findByRole("option", { name: "Composio (writer)" });
      fireEvent.change(connection, { target: { value: composio.id } });
      const tool = screen.getByLabelText("The tool");
      await within(tool).findByRole("option", { name: "Gmail: send email" });
      return tool;
    };

    /** An allow rule that names a meta-tool never matches a run of Composio tools. The server matches the tools a run names. */
    it("offers no meta-tool, and names each Composio tool as the card does", async () => {
      renderRules([fromPerson], [businessFunction()], toolRoutes);
      fireEvent.click(await screen.findByRole("button", { name: "Add rule" }));
      const tool = await pickComposio();
      const names = within(tool).getAllByRole("option").map((option) => option.textContent ?? "");
      expect(names.some((name) => /COMPOSIO|Composio tool/i.test(name))).toBe(false);
      expect(names.at(-2)).toBe("Write the slug of a tool");
      expect(names.at(-1)).toBe("Every tool of this connection");
    });

    it("takes a tool slug, names it, and refuses a meta-tool slug", async () => {
      const calls = renderRules([fromPerson], [businessFunction()], toolRoutes);
      fireEvent.click(await screen.findByRole("button", { name: "Add rule" }));
      const tool = await pickComposio();
      fireEvent.change(tool, { target: { value: "+slug" } });
      expect(screen.getByText("This connection reaches Gmail and Google Search Console.", { exact: false })).toBeInTheDocument();
      const slug = screen.getByLabelText("The tool slug");
      fireEvent.change(slug, { target: { value: "COMPOSIO_MULTI_EXECUTE_TOOL" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(calls.some((call) => call.method === "POST" && call.url === rulesUrl)).toBe(false);
      // The field's hint says how to write a slug, and the reason Save did not save does not say it again.
      expect(screen.getAllByText(/Write the slug of one tool, with its toolkit first\./u)).toHaveLength(1);
      expect(screen.getByText("Write the slug of the tool.")).toBeInTheDocument();
      fireEvent.change(slug, { target: { value: "gmail_delete_message" } });
      expect(screen.getByText("Hindsight OS reads this as Gmail: delete message.")).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "The rule" })).toHaveValue("The team may use Gmail: delete message on Composio (writer) without asking.");
      fireEvent.change(screen.getByRole("textbox", { name: "The rule" }), { target: { value: "The team may delete spam in Gmail." } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect((calls.find((call) => call.method === "POST" && call.url === rulesUrl)?.body as { tool: unknown }).tool).toEqual({ applicationKey: "composio", connectionId: composio.id, toolName: "GMAIL_DELETE_MESSAGE" }));
    });

    it("names a Composio tool on the row as the card does", async () => {
      const gmail = rule({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b31", text: "The team may send mail.", act: null, effect: "allow", tool: { applicationKey: "composio", connectionId: composio.id, toolName: "GMAIL_SEND_EMAIL" } });
      renderRules([gmail], [businessFunction()], toolRoutes);
      expect(await within(await rowOf("The team may send mail.")).findByText("Tool: Composio, Gmail: send email, on Composio (writer)")).toBeInTheDocument();
    });

    it("warns on a saved rule that names a Composio tool that runs other tools", async () => {
      const meta = rule({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b32", text: "The team may run Composio tools.", act: null, effect: "allow", tool: { applicationKey: "composio", connectionId: composio.id, toolName: "COMPOSIO_MULTI_EXECUTE_TOOL" } });
      renderRules([meta], [businessFunction()], toolRoutes);
      const row = await rowOf("The team may run Composio tools.");
      expect(within(row).getByText("This rule names a Composio tool that runs other tools. Hindsight OS matches each run by the tools it runs, so this rule lets no call through. Change it to name each tool.")).toBeInTheDocument();
    });
  });

  describe("what the agents check and what Hindsight OS stops", () => {
    it("offers only the acts Hindsight OS stops under Ask me first, and saves Guidance with no act", async () => {
      const calls = renderRules([fromPerson], [businessFunction()], toolRoutes);
      fireEvent.click(await screen.findByRole("button", { name: "Add rule" }));
      await userEvent.click(screen.getByRole("radio", { name: "Ask me first" }));
      const held = within(screen.getByLabelText("The act it holds")).getAllByRole("option").map((option) => option.textContent);
      expect(held).toContain("A merge of a pull request");
      expect(held).not.toContain("A payment or a paid plan");
      await userEvent.click(screen.getByRole("radio", { name: "Guidance" }));
      fireEvent.change(screen.getByRole("textbox", { name: "The rule" }), { target: { value: "Ask me before a paid plan." } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url === rulesUrl)?.body).toEqual({ text: "Ask me before a paid plan.", businessFunctionId: functionIds.shorts, effect: "hold", act: null }));
    });

    it("opens a rule on an act the agents check with Guidance chosen, and keeps its act", async () => {
      const spend = rule({ text: "Ask me before you spend money or start a paid plan.", act: "spend" });
      const calls = renderRules([spend], [businessFunction()], toolRoutes);
      const row = await rowOf("Ask me before you spend money or start a paid plan.");
      expect(within(row).getByText("The agents check this")).toBeInTheDocument();
      fireEvent.click(within(row).getByRole("button", { name: /^Change the rule/ }));
      expect(within(row).getByRole("radio", { name: "Guidance" })).toHaveAttribute("aria-checked", "true");
      fireEvent.change(within(row).getByRole("textbox", { name: "The rule" }), { target: { value: "Ask me before you spend money." } });
      fireEvent.click(within(row).getByRole("button", { name: "Save" }));
      // The change sends the sentence alone, so the server keeps the act.
      await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ text: "Ask me before you spend money.", reason: null }));
    });

    it("sends no setting when the act changes", async () => {
      const calls = renderRules([rule({ setting: { publishAfterHours: 12 } })], [businessFunction()], toolRoutes);
      const row = await rowOf("Hold every video for my approval before it goes out.");
      fireEvent.click(within(row).getByRole("button", { name: /^Change the rule/ }));
      fireEvent.change(within(row).getByLabelText("The act it holds"), { target: { value: "approve_preview" } });
      fireEvent.click(within(row).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({ effect: "hold", act: "approve_preview", setting: null }));
    });
  });

  describe("tool names on the row", () => {
    it("names a tool by its catalog title, as the picker does", async () => {
      const merge = rule({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b33", text: "The team may merge.", act: null, effect: "allow", tool: { applicationKey: "github", connectionId: github.id, toolName: "merge_pr" } });
      renderRules([merge], [businessFunction()], toolRoutes);
      expect(await within(await rowOf("The team may merge.")).findByText("Tool: GitHub, Merge a pull request, on GitHub (team)")).toBeInTheDocument();
    });

    it("says how wide a rule for every tool on every connection is", async () => {
      const wide = rule({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b34", text: "The team may use GitHub.", act: null, effect: "allow", tool: { applicationKey: "github", connectionId: null, toolName: null } });
      renderRules([wide], [businessFunction()], toolRoutes);
      const row = await rowOf("The team may use GitHub.");
      fireEvent.click(within(row).getByRole("button", { name: /^Change the rule/ }));
      expect(await within(row).findByText("This lets every tool of GitHub on every connection run without asking, including tools that delete.")).toBeInTheDocument();
    });
  });

  describe("access", () => {
    it("says why Save did not save only after the person tries, links the reason to the button, and moves focus to the field", async () => {
      const calls = renderRules([fromPerson], [businessFunction()], toolRoutes);
      fireEvent.click(await screen.findByRole("button", { name: "Add rule" }));
      const save = screen.getByRole("button", { name: "Save" });
      expect(save).toBeEnabled();
      expect(save).not.toHaveAccessibleDescription();
      expect(screen.queryByText("Choose what the rule does.")).toBeNull();
      await userEvent.click(save);
      expect(save).toHaveAccessibleDescription("Choose what the rule does.");
      expect(screen.getByRole("radio", { name: "Ask me first" })).toHaveFocus();
      await userEvent.click(screen.getByRole("radio", { name: "Ask me first" }));
      expect(save).toHaveAccessibleDescription("Choose the act.");
      await userEvent.click(save);
      expect(screen.getByLabelText("The act it holds")).toHaveFocus();
      await userEvent.click(screen.getByRole("radio", { name: "Let the team do it" }));
      expect(save).toHaveAccessibleDescription("Choose the connection.");
      await userEvent.click(screen.getByRole("radio", { name: "Guidance" }));
      expect(save).toHaveAccessibleDescription("Write the rule.");
      await userEvent.click(save);
      expect(screen.getByRole("textbox", { name: "The rule" })).toHaveFocus();
      fireEvent.change(screen.getByRole("textbox", { name: "The rule" }), { target: { value: "Write in plain words." } });
      expect(save).not.toHaveAccessibleDescription();
      expect(calls.some((call) => call.method === "POST" && call.url === rulesUrl)).toBe(false);
    });

    it("moves focus into the change form when it opens, and back to Change when it closes", async () => {
      renderRules([fromPerson], [businessFunction()], toolRoutes);
      const row = await rowOf("Never name a competing memory product in a post.");
      fireEvent.click(within(row).getByRole("button", { name: /^Change the rule/ }));
      await waitFor(() => expect(within(row).getByRole("radio", { name: "Guidance" })).toHaveFocus());
      fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(within(row).getByRole("button", { name: /^Change the rule/ })).toHaveFocus());
    });
  });

  describe("the rules that make the team ask", () => {
    const merge = rule({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b35", text: "Ask me before a pull request is merged.", act: "merge_pull_request" });

    it("counts the rules that make the team ask, and shows only them on request", async () => {
      renderRules([fromEntry, merge, fromPerson]);
      const block = await screen.findByTestId("team-rules");
      expect(await within(block).findByText("2 rules make the team ask you.")).toBeInTheDocument();
      fireEvent.click(within(block).getByRole("button", { name: "Show only these" }));
      expect(screen.queryByText("Never name a competing memory product in a post.", { selector: "p" })).toBeNull();
      expect(await rowOf("Ask me before a pull request is merged.")).toBeInTheDocument();
      fireEvent.click(within(block).getByRole("button", { name: "Show every rule" }));
      expect(await rowOf("Never name a competing memory product in a post.")).toBeInTheDocument();
    });

    it("stops asking with the same confirm and the same route as a held request's card", async () => {
      const calls = renderRules([merge], [businessFunction()], [
        { path: ruleUrl(merge.id, "/holding"), body: { ruleId: merge.id, scope: "function", functionName: "Example channel", teamName: "Video production", total: 2, here: null, elsewhere: null, cannotUndo: ["merge_pull_request"] } },
        { method: "POST", path: ruleUrl(merge.id, "/stop-holding"), status: 200, body: { ...merge, status: "dropped" } },
      ]);
      const row = await rowOf("Ask me before a pull request is merged.");
      fireEvent.click(within(row).getByRole("button", { name: "Stop asking: Ask me before a pull request is merged." }));
      expect(calls.some((call) => call.url.endsWith("/stop-holding"))).toBe(false);
      const ask = await within(row).findByRole("group", { name: "Stop asking for this in Example channel? 2 requests go ahead now. You cannot undo a merge of a pull request." });
      fireEvent.click(within(ask).getByRole("button", { name: "Stop asking" }));
      await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === ruleUrl(merge.id, "/stop-holding"))).toBe(true));
      // The row writes no change of its own. The stop drops the rule.
      expect(calls.some((call) => call.method === "PATCH")).toBe(false);
    });
  });

  /** A team page used to add a rule for every team, with no word that it changed the other teams. */
  it("adds a rule for every team only in the organization settings", async () => {
    renderRules([], [businessFunction(), sreFunction()]);
    fireEvent.click(await screen.findByRole("button", { name: "Add rule" }));
    const where = screen.getByRole("combobox", { name: "Business function" });
    expect(within(where).getAllByRole("option").map((option) => option.textContent)).toEqual(["Example channel", "Keep the site up"]);
  });

  it("names the one business function as text, with no select", async () => {
    renderRules([]);
    fireEvent.click(await screen.findByRole("button", { name: "Add rule" }));
    const form = screen.getByTestId("add-rule");
    expect(within(form).queryByRole("combobox", { name: "Business function" })).toBeNull();
    expect(within(form).getByText("Business function")).toBeInTheDocument();
    expect(within(form).getByText("Example channel")).toBeInTheDocument();
  });

  it("adds a rule for every team in the organization settings, and lists its rules there", async () => {
    const calls = mockFetch(ruleRoutes([guardrail]));
    renderWithProviders(<TeamRules functions={[]} scope="organization" />, { company: company() });
    expect(await screen.findByRole("heading", { name: "Rules for every team" })).toBeInTheDocument();
    // The server does not see a payment, so the agents check it.
    expect(within(await rowOf("Ask me before you spend money or start a paid plan.")).getByText("The agents check this")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    const form = screen.getByTestId("add-rule");
    // The organization adds for every team, so the form says so and offers no select.
    expect(within(form).getByText("Every team")).toBeInTheDocument();
    expect(within(form).queryByRole("combobox")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Guidance" }));
    fireEvent.change(screen.getByLabelText("The rule"), { target: { value: "Write in plain words." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((call) => call.method === "POST" && call.url === rulesUrl)?.body).toEqual({ text: "Write in plain words.", businessFunctionId: null, effect: "hold", act: null }));
  });

  it("gives each function its own list when the team has several, then the rules for every team", async () => {
    const sreRule = rule({ id: ruleIds.earlier, businessFunctionId: functionIds.sre, text: "Page me for every outage.", act: null });
    renderRules([fromPerson, sreRule, guardrail], [businessFunction(), sreFunction()]);
    expect(await screen.findByRole("heading", { name: "Example channel" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Keep the site up" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Every team" })).toBeNull();
    // Both function lists carry the rule for every team. It shows once, read-only, as the organization's.
    expect(await screen.findByTestId("organization-rules")).toHaveTextContent("Ask me before you spend money or start a paid plan.");
    // A rule sits under the name of its own function.
    expect((await rowOf("Page me for every outage.")).closest("[data-testid='function-rules']")).toHaveTextContent(/^Keep the site up/);
  });

  it("changes a rule, and the list shows the new sentence", async () => {
    const calls = renderRules([fromPerson]);
    fireEvent.click(within(await rowOf("Never name a competing memory product in a post.")).getByRole("button", { name: /^Change the rule/ }));
    fireEvent.change(screen.getByLabelText("The rule"), { target: { value: "Never name a competing product in a post." } });
    fireEvent.change(screen.getByLabelText("Reason for the change (optional)"), { target: { value: "It covers more than memory." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await rowOf("Never name a competing product in a post.")).toBeInTheDocument();
    expect(screen.queryByLabelText("The rule")).toBeNull();
    expect(calls.find((call) => call.method === "PATCH")).toEqual({ method: "PATCH", url: ruleUrl(ruleIds.person), body: { text: "Never name a competing product in a post.", reason: "It covers more than memory." } });
  });

  it("shows the server's sentence when a change changes nothing", async () => {
    renderRules([fromPerson], [businessFunction()], [{ method: "PATCH", path: ruleUrl(ruleIds.person), status: 400, body: apiError("validation_failed", "Change at least one part of the rule.") }]);
    fireEvent.click(within(await rowOf("Never name a competing memory product in a post.")).getByRole("button", { name: /^Change the rule/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Change at least one part of the rule.");
    // The form stays open, so the person can fix it.
    expect(screen.getByLabelText("The rule")).toBeInTheDocument();
  });

  it("removes a rule through the drop route, and the list no longer shows it", async () => {
    const calls = renderRules([fromPerson, fromEntry]);
    const row = await rowOf("Never name a competing memory product in a post.");
    fireEvent.click(within(row).getByRole("button", { name: "Remove the rule: Never name a competing memory product in a post." }));
    // It asks once, on the row. Nothing is sent before the person says yes.
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.click(within(within(row).getByRole("group", { name: "Remove this rule? The agents stop checking it." })).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByText("Never name a competing memory product in a post.")).toBeNull());
    expect(calls.some((call) => call.method === "POST" && call.url === ruleUrl(ruleIds.person, "/drop"))).toBe(true);
    expect(screen.getByText("Hold every video for my approval before it goes out.")).toBeInTheDocument();
  });

  /** A drop can release the requests the rule held, so the tasks and "Waiting on you" are read again. */
  it("reads every view of the organization again after a drop", async () => {
    mockFetch(ruleRoutes([fromPerson, fromEntry]));
    const { client } = renderWithProviders(<TeamRules functions={[businessFunction()]} />, { company: company() });
    const refresh = jest.spyOn(client, "invalidateQueries");
    const row = await rowOf("Never name a competing memory product in a post.");
    fireEvent.click(within(row).getByRole("button", { name: "Remove the rule: Never name a competing memory product in a post." }));
    fireEvent.click(within(within(row).getByRole("group", { name: "Remove this rule? The agents stop checking it." })).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.company(ids.company) }));
  });

  it("shows a proposal with its agent and reason, and Accept and Decline", async () => {
    const calls = renderRules([fromPerson, proposal]);
    const row = await rowOf("When two functions want the same slot, my own function keeps it.");
    expect(within(row).getByText("Proposed")).toBeInTheDocument();
    await waitFor(() => expect(row).toHaveTextContent("Proposed by Casey Morgan, Oct 27, 2026. DevRel missed the 21 and 26 October slots while its requests waited."));
    expect(within(row).getByRole("button", { name: "Decline the rule: When two functions want the same slot, my own function keeps it." })).toHaveTextContent("Decline");
    expect(within(row).queryByRole("button", { name: /^Change the rule/ })).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === ruleUrl(ruleIds.proposal, "/accept"))).toBe(true));
    // The accepted rule is a new row. It is active, so it shows no Proposed badge.
    await waitFor(() => expect(within(screen.getByText("When two functions want the same slot, my own function keeps it.").closest("[data-testid='rule']") as HTMLElement).queryByText("Proposed")).toBeNull());
  });

  it("refreshes the count of what waits on the person when the person accepts a proposal", async () => {
    const calls = mockFetch(ruleRoutes([fromPerson, proposal]));
    const { client } = renderWithProviders(<TeamRules functions={[businessFunction()]} />, { company: company() });
    const refresh = jest.spyOn(client, "invalidateQueries");
    const row = await rowOf("When two functions want the same slot, my own function keeps it.");
    fireEvent.click(within(row).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === ruleUrl(ruleIds.proposal, "/accept"))).toBe(true));
    await waitFor(() => expect(refresh).toHaveBeenCalledWith({ queryKey: queryKeys.waiting(ids.company) }));
  });

  /** The person comes to see the rules. A proposal waits on them, so it leads, apart from the rules in force. */
  it("puts what waits on the person first, then each function's own rules, then its standard guardrails", async () => {
    const standard = rule({ id: ruleIds.earlier, source: "guardrail", text: "Ask me before you delete or overwrite anything outside Hindsight OS.", act: "delete_outside" });
    renderRules([fromPerson, standard, proposal]);
    const waiting = await screen.findByTestId("rules-waiting");
    expect(within(waiting).getByRole("heading", { name: "1 waits on you" })).toBeInTheDocument();
    expect(within(waiting).getByText("When two functions want the same slot, my own function keeps it.")).toBeInTheDocument();
    const fn = screen.getByTestId("function-rules");
    expect(within(fn).queryByText("When two functions want the same slot, my own function keeps it.")).toBeNull();
    const heading = within(fn).getByRole("heading", { name: "1 standard guardrail" });
    expect((await rowOf("Never name a competing memory product in a post.")).compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(heading.compareDocumentPosition(await rowOf("Ask me before you delete or overwrite anything outside Hindsight OS.")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("declines a proposal through the drop route, after it asks once", async () => {
    const calls = renderRules([proposal]);
    const row = await rowOf("When two functions want the same slot, my own function keeps it.");
    fireEvent.click(within(row).getByRole("button", { name: /^Decline the rule/ }));
    const ask = within(row).getByRole("group", { name: "Decline this rule? It does not come into force." });
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    // Focus goes to the safe answer, so a stray Enter changes nothing.
    expect(within(ask).getByRole("button", { name: "Keep it" })).toHaveFocus();
    fireEvent.click(within(ask).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === ruleUrl(ruleIds.proposal, "/drop"))).toBe(true));
  });

  /** The agents do not check a rule Hindsight OS holds, so the question says what the person loses. */
  it("asks about the approval when the rule it removes is one Hindsight OS holds, and Keep it changes nothing", async () => {
    const calls = renderRules([fromEntry]);
    const row = await rowOf("Hold every video for my approval before it goes out.");
    const remove = within(row).getByRole("button", { name: /^Remove the rule/ });
    fireEvent.click(remove);
    const ask = within(row).getByRole("group", { name: "Remove this rule? This act no longer waits for your approval. What the rule holds now goes ahead." });
    fireEvent.click(within(ask).getByRole("button", { name: "Keep it" }));
    expect(within(row).queryByRole("group")).toBeNull();
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    await waitFor(() => expect(within(row).getByRole("button", { name: /^Remove the rule/ })).toHaveFocus());
  });

  it("lists the earlier versions of a rule with author, time and reason", async () => {
    const earlier = rule({ id: ruleIds.earlier, text: "Never name a competitor.", reason: null, retiredAt: "2026-10-24T09:00:00.000Z", createdAt: "2026-10-20T18:30:00.000Z" });
    const current = rule({ text: "Never name a competing memory product in a post.", reason: "You sent back the first pilot board post.", replacesRuleId: ruleIds.earlier, createdAt: "2026-10-24T09:00:00.000Z" });
    renderRules([current], [businessFunction()], [{ path: ruleUrl(ruleIds.person, "/history"), body: { items: [earlier, current] } }]);
    fireEvent.click(within(await rowOf("Never name a competing memory product in a post.")).getByRole("button", { name: /^History of the rule/ }));
    const history = await screen.findByTestId("rule-history");
    const row = (await within(history).findByText("Never name a competitor.")).closest("li") as HTMLElement;
    expect(row).toHaveTextContent("No reason given.");
    expect(row).toHaveTextContent("Local Operator");
    expect(row).toHaveTextContent("Oct 20, 2026, 6:30 PM");
    // The current row is the rule itself, so the history lists only the earlier one.
    expect(within(history).getAllByRole("listitem")).toHaveLength(1);
  });

  it("names the reason a version was written", async () => {
    const earlier = rule({ id: ruleIds.earlier, text: "First text.", reason: "The catalog entry wrote it.", createdBy: { kind: "agent", id: ids.cmo } });
    renderRules([fromPerson], [businessFunction()], [{ path: ruleUrl(ruleIds.person, "/history"), body: { items: [earlier, fromPerson] } }]);
    fireEvent.click(within(await rowOf("Never name a competing memory product in a post.")).getByRole("button", { name: /^History of the rule/ }));
    const row = (await screen.findByText("First text.")).closest("li") as HTMLElement;
    expect(row).toHaveTextContent("Reason: The catalog entry wrote it.");
    await waitFor(() => expect(row).toHaveTextContent("Casey Morgan"));
  });

  /** Part E3: one offer, with the same answers on the rules screen, the card and Waiting on you. */
  it("shows the offer with its count, and Hold one in 5 changes the rule to the setting it offers", async () => {
    const calls = renderRules([rule({ cleanInARow: 20, offers: [{ kind: "sample", setting: { sampleOneIn: 5 } }, { kind: "stop" }] })]);
    const offer = await screen.findByTestId("rule-offer");
    expect(offer).toHaveTextContent("Approved 20 in a row with no change. You can ask less from now on.");
    expect(within(offer).getByRole("button", { name: "Stop asking for this" })).toBeInTheDocument();
    fireEvent.click(within(offer).getByRole("button", { name: "Hold one in 5" }));
    // It says what changes before it changes it.
    const ask = screen.getByRole("group", { name: "Hold one in 5? Then 4 in 5 go out without your approval." });
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
    fireEvent.click(within(ask).getByRole("button", { name: "Hold one in 5" }));
    await waitFor(() => expect(screen.queryByTestId("rule-offer")).toBeNull());
    expect(calls.find((call) => call.method === "PATCH")).toEqual({ method: "PATCH", url: ruleUrl(ruleIds.person), body: { setting: { sampleOneIn: 5 } } });
    expect(await rowOf("Hold every video for my approval before it goes out.")).toHaveTextContent("One in 5 waits for you.");
  });

  it("shows the offer, and Not now declines it", async () => {
    const calls = renderRules([rule({ cleanInARow: 20, offers: [{ kind: "sample", setting: { sampleOneIn: 5 } }, { kind: "stop" }] })]);
    fireEvent.click(within(await screen.findByTestId("rule-offer")).getByRole("button", { name: "Not now" }));
    await waitFor(() => expect(screen.queryByTestId("rule-offer")).toBeNull());
    expect(calls.some((call) => call.method === "POST" && call.url === ruleUrl(ruleIds.person, "/decline-offer"))).toBe(true);
    expect(calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  it("allows the tool of the last approval from the offer, with the rule the server names", async () => {
    const tool = { applicationKey: "github", connectionId: github.id, toolName: "delete_branch" };
    const hold = rule({ text: "Ask me before you delete or overwrite anything outside Hindsight OS.", act: "delete_outside", source: "guardrail", cleanInARow: 5, offers: [{ kind: "allow_tool", tool, text: "The team may use Delete a branch in GitHub without asking." }, { kind: "stop" }] });
    const calls = renderRules([hold], [businessFunction()], toolRoutes);
    const offer = await screen.findByTestId("rule-offer");
    fireEvent.click(within(offer).getByRole("button", { name: "Allow this tool" }));
    const ask = screen.getByRole("group", { name: 'Add this rule? "The team may use Delete a branch in GitHub without asking." Calls of this tool no longer wait for your approval.' });
    fireEvent.click(within(ask).getByRole("button", { name: "Add the rule" }));
    await waitFor(() =>
      expect(calls.find((call) => call.method === "POST" && call.url === rulesUrl)?.body).toEqual({ businessFunctionId: functionIds.shorts, text: "The team may use Delete a branch in GitHub without asking.", act: null, setting: null, effect: "allow", tool }),
    );
  });

  it("stops asking from the offer with the same confirm as the row", async () => {
    const trusted = rule({ cleanInARow: 5, offers: [{ kind: "stop" }] });
    const calls = renderRules([trusted], [businessFunction()], [
      { path: ruleUrl(trusted.id, "/holding"), body: { ruleId: trusted.id, scope: "function", functionName: "Example channel", teamName: "Video production", total: 0, here: null, elsewhere: null, cannotUndo: [] } },
      { method: "POST", path: ruleUrl(trusted.id, "/stop-holding"), status: 200, body: { ...trusted, status: "dropped" } },
    ]);
    const offer = await screen.findByTestId("rule-offer");
    fireEvent.click(within(offer).getByRole("button", { name: "Stop asking for this" }));
    const ask = await within(offer).findByRole("group", { name: "Stop asking for this in Example channel? Nothing waits on this rule now." });
    fireEvent.click(within(ask).getByRole("button", { name: "Stop asking" }));
    await waitFor(() => expect(calls.some((call) => call.method === "POST" && call.url === ruleUrl(trusted.id, "/stop-holding"))).toBe(true));
  });

  it("counts the clean approvals on a hold row, and says nothing at zero", async () => {
    renderRules([rule({ cleanInARow: 3 }), fromPerson]);
    expect(within(await rowOf("Hold every video for my approval before it goes out.")).getByTestId("rule-clean-count")).toHaveTextContent("Approved 3 in a row with no change.");
    expect(within(await rowOf("Never name a competing memory product in a post.")).queryByTestId("rule-clean-count")).toBeNull();
  });
});
