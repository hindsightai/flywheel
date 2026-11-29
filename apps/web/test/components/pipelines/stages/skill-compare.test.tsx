import { screen, within } from "@testing-library/react";
import type { SkillPartChange } from "@hindsight-os/shared";
import { api, company, ids } from "@test/fixtures";
import { apiError, mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { SkillCompare } from "../../../../src/components/pipelines/stages/skill-compare";
import { stageSkillId } from "../../../../src/components/pipelines/test-fixtures";

const path = `${api(`/companies/${ids.company}`)}/skills/${stageSkillId}/versions/4/compare?against=3`;
const parts: SkillPartChange[] = [
  { heading: null, status: "same", before: "Open this for a draft.", after: "Open this for a draft." },
  { heading: "Write the page", status: "changed", before: "## Write the page\n\nWrite it.", after: "## Write the page\n\nWrite it in the voice of the style guide." },
  { heading: "Links to competitors", status: "added", before: null, after: "## Links to competitors\n\nGive each link the attribute nofollow." },
  { heading: "Old checks", status: "removed", before: "## Old checks\n\nCount the words.", after: null },
];

function show(body: unknown, status = 200) {
  mockFetch([{ path, status, body }]);
  renderWithProviders(<SkillCompare skill={{ id: stageSkillId, name: "drafting-a-page" }} versionNumber={4} against={3} onClose={jest.fn()} />, { company: company() });
}
const partOf = async (heading: string) => (await screen.findByRole("heading", { name: heading })).closest("li")!;

describe("the compare of 2 versions of a skill", () => {
  it("gives the 2 versions in its title, and counts the parts by status", async () => {
    show({ skillId: stageSkillId, versionNumber: 4, against: 3, parts });
    const dialog = await screen.findByRole("dialog", { name: "Version 3 and version 4 of drafting-a-page" });
    expect(await within(dialog).findByText("1 changed, 1 added, 1 removed, 1 same.")).toBeInTheDocument();
  });

  it("shows both texts of a changed part, the earlier version first, with no heading line in the text", async () => {
    show({ skillId: stageSkillId, versionNumber: 4, against: 3, parts });
    const part = await partOf("Write the page");
    expect(within(part).getByText("Changed")).toBeInTheDocument();
    const texts = within(part).getAllByTestId("markdown");
    expect(texts.map((text) => text.textContent)).toEqual(["Write it.", "Write it in the voice of the style guide."]);
    expect(within(part).getByText("Version 3").compareDocumentPosition(within(part).getByText("Version 4")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows only the new text of an added part", async () => {
    show({ skillId: stageSkillId, versionNumber: 4, against: 3, parts });
    const part = await partOf("Links to competitors");
    expect(within(part).getByText("Added")).toBeInTheDocument();
    expect(within(part).getByText("Version 4")).toBeInTheDocument();
    expect(within(part).queryByText("Version 3")).toBeNull();
    expect(within(part).getByTestId("markdown")).toHaveTextContent("Give each link the attribute nofollow.");
  });

  it("shows only the earlier text of a removed part", async () => {
    show({ skillId: stageSkillId, versionNumber: 4, against: 3, parts });
    const part = await partOf("Old checks");
    expect(within(part).getByText("Removed")).toBeInTheDocument();
    expect(within(part).getByText("Version 3")).toBeInTheDocument();
    expect(within(part).queryByText("Version 4")).toBeNull();
  });

  it("shows a part that is the same with its status in words and no text", async () => {
    show({ skillId: stageSkillId, versionNumber: 4, against: 3, parts });
    const part = await partOf("Text before the first heading");
    expect(within(part).getByText("Same")).toBeInTheDocument();
    expect(within(part).queryByTestId("markdown")).toBeNull();
  });

  it("says so when the 2 versions have no text", async () => {
    show({ skillId: stageSkillId, versionNumber: 4, against: 3, parts: [] });
    expect(await screen.findByText("The 2 versions have no text.")).toBeInTheDocument();
  });

  it("shows the error of a failed read", async () => {
    show(apiError("not_found", "Version not found"), 404);
    expect(await screen.findByRole("alert")).toHaveTextContent("Version not found");
  });
});
