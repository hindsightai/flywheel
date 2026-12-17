import { screen } from "@testing-library/react";
import { api, artifact, company, documentDetail, ids } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { RequestFiles } from "../../../src/components/tasks/request-files";

const base = api(`/companies/${ids.company}`);

/** 2 Dec 2026, MYORGA-428: the boss was asked to approve a document that showed only as a folded title. */
describe("a document on a request", () => {
  it("shows the whole document open, with its title, before the boss answers", async () => {
    const whole = `# How Gopher does each step\n\nThe fact check comes first.\n\n${"Every rule of the script. ".repeat(80)}The last line of the build.`;
    mockFetch([
      { path: `${base}/artifacts/${ids.artifact}`, body: artifact({ id: ids.artifact, title: "How Gopher does each step of a Short", documentId: ids.document, body: null, preview: "The fact check comes first.", asset: null }) },
      { path: `${base}/documents/${ids.document}`, body: documentDetail({ id: ids.document, currentRevision: { ...documentDetail().currentRevision, body: whole } }) },
    ]);
    renderWithProviders(<RequestFiles companyId={ids.company} attachments={[{ artifactId: ids.artifact, caption: "" }]} />, { company: company() });
    const shown = await screen.findByTestId("request-document");
    expect(shown).toHaveTextContent("How Gopher does each step of a Short");
    expect(shown.closest("details")).toBeNull();
    expect(await screen.findByText(/The last line of the build\./)).toBeVisible();
  });
});
