import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { api, company, ids, me } from "@test/fixtures";
import { apiError, mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { StageHistoryList } from "../../../../src/components/pipelines/stages/stage-history";
import { noteReason, ruleItem, skillVersionItem, stageChangeItem, stageSkillId } from "../../../../src/components/pipelines/test-fixtures";
import { detail } from "../../../../src/components/skills/test-fixtures";

type Props = Partial<Parameters<typeof StageHistoryList>[0]>;
const base = api(`/companies/${ids.company}`);

function show(props: Props, routes: MockRoute[] = []) {
  const calls = mockFetch(routes);
  const onWentBack = jest.fn();
  const onShowMore = jest.fn();
  renderWithProviders(<StageHistoryList items={[]} currentVersion={2} hasMore={false} loadingMore={false} onShowMore={onShowMore} onWentBack={onWentBack} {...props} />, { company: company() });
  return { calls, onWentBack, onShowMore };
}

describe("the history of a stage", () => {
  it("says that nothing changed when the history is empty", () => {
    show({});
    expect(screen.getByText("Nothing changed in this stage yet.")).toBeInTheDocument();
  });

  it("shows who wrote a version of the skill, the day, and how many parts changed", () => {
    show({ items: [skillVersionItem()] });
    const row = screen.getByRole("listitem");
    expect(within(row).getByText("Editor wrote version 2 of the skill.")).toBeInTheDocument();
    expect(within(row).getByText("Nov 23")).toBeInTheDocument();
    expect(within(row).getByText("Changed 2 of 6 parts.")).toBeInTheDocument();
  });

  it("gives 1 sentence for each kind of change to the parts", () => {
    show({ items: [skillVersionItem({ parts: { added: 1, changed: 1, removed: 2, partsBefore: 5 } })] });
    expect(screen.getByText("Added 1 part. Changed 1 of 5 parts. Removed 2 of 5 parts.")).toBeInTheDocument();
  });

  it("says that no part changed when the counts are 0", () => {
    show({ items: [skillVersionItem({ parts: { added: 0, changed: 0, removed: 0, partsBefore: 4 } })] });
    expect(screen.getByText("No part changed.")).toBeInTheDocument();
  });

  it("shows the first version from Hindsight OS with no counts and no buttons", () => {
    show({ items: [skillVersionItem({ versionNumber: 1, versionBefore: null, writer: { kind: "product", id: null, name: null } })], currentVersion: 1 });
    expect(screen.getByText("Hindsight OS installed version 1 of the skill.")).toBeInTheDocument();
    expect(screen.queryByText(/parts?\./)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("calls the reader You when the reader wrote the version", async () => {
    show({ items: [skillVersionItem({ writer: { kind: "person", id: ids.operator, name: "Local Operator" }, reasonText: "Reset to version 1" })] }, [{ path: api("/me"), body: me() }]);
    expect(await screen.findByText("You wrote version 2 of the skill.")).toBeInTheDocument();
    expect(screen.getByText("The reason that you gave: Reset to version 1")).toBeInTheDocument();
  });

  it("quotes the note of the person, says where the note is, and gives the reason of the writer", () => {
    show({ items: [skillVersionItem({ reason: noteReason(), reasonText: "The article had a link to the home page." })] });
    expect(screen.getByText("“Put the full link to the preview at the top.”")).toBeInTheDocument();
    expect(screen.getByText('Your note on "LongMemEval explained".')).toBeInTheDocument();
    expect(screen.getByText("The reason that Editor gave: The article had a link to the home page.")).toBeInTheDocument();
  });

  it("quotes a rule of the person when a rule is the reason", () => {
    show({ items: [skillVersionItem({ reason: noteReason({ kind: "rule_made", text: "Show the address of the live page.", writtenOn: null, noteSourceId: null }) })] });
    expect(screen.getByText("“Show the address of the live page.”")).toBeInTheDocument();
    expect(screen.getByText("A rule that you made.")).toBeInTheDocument();
  });

  it("shows no quote for a version with no reason", () => {
    show({ items: [skillVersionItem()] });
    expect(document.querySelector("blockquote")).toBeNull();
  });

  it("shows a change to the stage with the field, the earlier value, the new value and the reason", () => {
    show({ items: [stageChangeItem({ reason: noteReason() })] });
    const row = screen.getByRole("listitem");
    expect(within(row).getByText("Editor changed what this stage hands over.")).toBeInTheDocument();
    expect(within(row).getByText("Nov 20")).toBeInTheDocument();
    expect(within(row).getByText("Earlier").nextElementSibling).toHaveTextContent("A sorted request.");
    expect(within(row).getByText("Now").nextElementSibling).toHaveTextContent("A sorted request with its priority.");
    expect(within(row).getByText('Your note on "LongMemEval explained".')).toBeInTheDocument();
  });

  it("says None for a stage change from no value", () => {
    show({ items: [stageChangeItem({ field: "owner", earlier: null, now: "Writer" })] });
    expect(screen.getByText("Editor changed the owner of this stage.")).toBeInTheDocument();
    expect(screen.getByText("Earlier").nextElementSibling).toHaveTextContent("None");
  });

  it("shows a rule that a person made for the stage, with its text and the day", () => {
    show({ items: [ruleItem()] });
    const row = screen.getByRole("listitem");
    expect(within(row).getByText("Dana made a rule for this stage.")).toBeInTheDocument();
    expect(within(row).getByText("Put the full link to the preview at the top.")).toBeInTheDocument();
    expect(within(row).getByText("Nov 21")).toBeInTheDocument();
  });

  it("calls the reader You when the reader removed the rule", async () => {
    show({ items: [ruleItem({ event: "removed", writer: { kind: "person", id: ids.operator, name: "Local Operator" } })] }, [{ path: api("/me"), body: me() }]);
    expect(await screen.findByText("You removed a rule of this stage.")).toBeInTheDocument();
  });

  it("gives the agent that proposed a rule, and the note that the agent worked from", () => {
    show({ items: [ruleItem({ writer: { kind: "agent", id: ids.operator, name: "Editor" }, reason: noteReason({ text: "Show the address of the live page." }) })] });
    expect(screen.getByText("Editor proposed a rule for this stage. The rule became active on this day.")).toBeInTheDocument();
    expect(screen.getByText("“Show the address of the live page.”")).toBeInTheDocument();
    expect(screen.getByText('Your note on "LongMemEval explained".')).toBeInTheDocument();
  });

  it("offers the compare on each version with a version before, and the way back only on the newest version", () => {
    show({ items: [skillVersionItem({ versionNumber: 3, versionBefore: 2 }), skillVersionItem({ versionNumber: 2, versionBefore: 1 }), skillVersionItem({ versionNumber: 1, versionBefore: null })], currentVersion: 3 });
    expect(screen.getByRole("button", { name: "Compare with version 2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Compare with version 1" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Go back to version/ })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Go back to version 2" })).toBeInTheDocument();
  });

  it("opens the compare of a version with the version before", async () => {
    const { calls } = show({ items: [skillVersionItem()] }, [
      { path: `${base}/skills/${stageSkillId}/versions/2/compare?against=1`, body: { skillId: stageSkillId, versionNumber: 2, against: 1, parts: [{ heading: "Sort the request", status: "same", before: "# Sort the request\n\nRead it.", after: "# Sort the request\n\nRead it." }] } },
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Compare with version 1" }));
    expect(await screen.findByRole("dialog", { name: "Version 1 and version 2 of sorting-a-request" })).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith("/versions/2/compare?against=1"))).toBe(true);
  });

  it("asks the person to confirm, then goes back to the version before and tells the caller", async () => {
    const { calls, onWentBack } = show({ items: [skillVersionItem()] }, [{ method: "POST", path: `${base}/skills/${stageSkillId}/versions/1/reset`, status: 200, body: detail({ id: stageSkillId }) }]);
    await userEvent.click(screen.getByRole("button", { name: "Go back to version 1" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Go back to version 1?" });
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    await userEvent.click(within(dialog).getByRole("button", { name: "Go back to version 1" }));
    await waitFor(() => expect(onWentBack).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith("The skill has the text of version 1 again.");
  });

  it("goes back to no version when the person cancels", async () => {
    const { calls, onWentBack } = show({ items: [skillVersionItem()] });
    await userEvent.click(screen.getByRole("button", { name: "Go back to version 1" }));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    expect(onWentBack).not.toHaveBeenCalled();
  });

  it("shows the refusal of the server when the way back is refused", async () => {
    const refusal = "Version 1 is the current version. Give an earlier version.";
    const { onWentBack } = show({ items: [skillVersionItem()] }, [{ method: "POST", path: `${base}/skills/${stageSkillId}/versions/1/reset`, status: 409, body: apiError("conflict", refusal, { field: "versionNumber" }) }]);
    await userEvent.click(screen.getByRole("button", { name: "Go back to version 1" }));
    await userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Go back to version 1" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(refusal, undefined));
    expect(onWentBack).not.toHaveBeenCalled();
  });

  it("offers the next page only when the history has one", async () => {
    const { onShowMore } = show({ items: [skillVersionItem()], hasMore: true });
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(onShowMore).toHaveBeenCalledTimes(1);
  });

  it("offers no next page at the end of the history", () => {
    show({ items: [skillVersionItem()] });
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
});
