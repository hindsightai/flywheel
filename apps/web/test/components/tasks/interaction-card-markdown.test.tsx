import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TaskInteraction } from "@hindsight-os/shared";
import { api, company, interaction, me } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { InteractionCard } from "../../../src/components/tasks/interaction-card";

// What the agent and the person write is Markdown, and these tests read it parsed, so they load the real renderer.
jest.mock("react-markdown", () => jest.requireActual("react-markdown/actual"));
jest.mock("remark-gfm", () => jest.requireActual("remark-gfm/actual"));

function open(row: TaskInteraction) {
  mockFetch([{ path: api("/me"), body: me() }]);
  renderWithProviders(<InteractionCard interaction={row} companyId={row.companyId} />, { company: company() });
}

/** The shape of the question on MYORGA-385: an opening, numbered concepts with steps under each, and a closing paragraph. */
const concepts = [
  "From now on, each idea comes to you as a **rough concept** before anyone writes a script.",
  "",
  "1. Why a recycling plant uses spinning magnets",
  "   - Start: people pick items off a moving belt by hand.",
  "   - End: every sorted bale sells for more.",
  "2. Why the person next to you on a plane paid half",
  "   - Start: every seat costs the same.",
  "",
  "If you pick none, the team brings new concepts. See ACME-12.",
].join("\n");

/** Issue #8: a request card printed the agent's question and the person's note as one block of typed characters. */
describe("InteractionCard Markdown", () => {
  it("shows a question as Markdown: bold, a numbered list with a list under it, and paragraphs", () => {
    open(
      interaction({
        kind: "questions",
        title: "3 rough concepts for the empty slots: which go on to a script?",
        payload: { questions: [{ id: "pick", prompt: concepts, selectionMode: "single", required: true, allowOther: false, options: [{ id: "one", label: "1. Recycling plant" }, { id: "two", label: "2. Plane seats" }] }] },
      }),
    );
    const group = screen.getByRole("group", { name: "3 rough concepts for the empty slots: which go on to a script?" });
    expect(within(group).getByText("rough concept").tagName).toBe("STRONG");
    expect(within(group).getByText(/^From now on/).tagName).toBe("P");
    expect(within(group).getByText(/^If you pick none/).tagName).toBe("P");
    const numbered = within(group).getAllByRole("list").find((list) => list.tagName === "OL")!;
    expect(within(numbered).getAllByRole("listitem").filter((item) => item.parentElement === numbered)).toHaveLength(2);
    expect(within(numbered).getByText("Start: every seat costs the same.").closest("ul")!.closest("ol")).toBe(numbered);
    expect(group).not.toHaveTextContent("**");
    expect(within(group).getByRole("link", { name: "ACME-12" })).toHaveAttribute("href", expect.stringContaining("/c/acme/tasks/ACME-12"));
    // The group of choices keeps a short name, and the whole question describes it.
    expect(group).toHaveAccessibleDescription(expect.stringContaining("Why a recycling plant uses spinning magnets"));
    expect(screen.getByRole("radiogroup", { name: "3 rough concepts for the empty slots: which go on to a script?" })).toBeInTheDocument();
    // The options stay as the agent labelled them.
    expect(screen.getByRole("radio", { name: "1. Recycling plant" })).toBeInTheDocument();
  });

  it("names each of several long questions by its number and its first line", () => {
    open(
      interaction({
        kind: "questions",
        title: "Two choices",
        payload: {
          questions: [
            { id: "pick", prompt: concepts, selectionMode: "single", required: true, allowOther: false, options: [{ id: "one", label: "Recycling" }] },
            { id: "when", prompt: "When should it go out?", selectionMode: "single", required: true, allowOther: false, options: [{ id: "now", label: "Now" }] },
          ],
        },
      }),
    );
    expect(screen.getByRole("group", { name: "1. From now on, each idea comes to you as a rough concept before anyone writes a script." })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "2. When should it go out?" })).toBeInTheDocument();
  });

  it("shows the prompt and the details of an approval as Markdown", async () => {
    open(
      interaction({
        kind: "confirmation",
        title: "Publish the script?",
        payload: { prompt: "The script is ready.\n\n**Check** two things:\n\n- the hook\n- the ending", details: "First paragraph.\n\n1. One\n2. Two", acceptLabel: "Publish", rejectLabel: "Not yet", rejectRequiresReason: false },
      }),
    );
    const card = screen.getByRole("article", { name: "Publish the script?" });
    expect(within(card).getByText("Check").tagName).toBe("STRONG");
    expect(within(card).getByText("The script is ready.").tagName).toBe("P");
    expect(within(card).getByText("the ending").tagName).toBe("LI");
    await userEvent.click(within(card).getByRole("button", { name: "Details" }));
    expect(within(card).getByText("First paragraph.").tagName).toBe("P");
    expect(within(card).getByText("Two").tagName).toBe("LI");
    expect(card).not.toHaveTextContent("**");
  });

  it("shows the person's note on an answered card with its paragraphs and list", () => {
    open(
      interaction({
        kind: "confirmation",
        status: "change_requested",
        title: "Approve the script",
        result: { note: "Two changes.\n\n- Cut beat **6**.\n- Keep the hook.\n\nThen send it back." },
      }),
    );
    const card = screen.getByRole("article");
    expect(within(card).getByText("Two changes.").tagName).toBe("P");
    expect(within(card).getByText("Keep the hook.").tagName).toBe("LI");
    expect(within(card).getByText("6").tagName).toBe("STRONG");
    expect(within(card).getByText("Then send it back.").tagName).toBe("P");
  });
});
