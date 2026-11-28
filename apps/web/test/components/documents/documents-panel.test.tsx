import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import type { Document as DocumentRow } from "@hindsight-os/shared";
import { api, cmo, company, documentDetail, documentRow, ids, interaction, me, revision, revisionSummary, writer } from "@test/fixtures";
import { mockFetch, type MockRoute } from "@test/mock-fetch";
import { renderWithProviders } from "@test/render";
import { DocumentsPanel } from "../../../src/components/documents/documents-panel";

const base = api(`/companies/${ids.company}`);
const docsPath = `${base}/documents`;
const listPath = `${docsPath}?ownerKind=task&ownerId=${ids.task1}`;
const shared = (): MockRoute[] => [
  { path: `${base}/agents`, body: { items: [cmo(), writer()] } },
  { path: api("/me"), body: me() },
];
const panel = () => renderWithProviders(<DocumentsPanel ownerKind="task" ownerId={ids.task1} />, { company: company() });

describe("DocumentsPanel", () => {
  /** A pipeline owns a plan. The request on the task names it, so the task lists it with the task's own documents. */
  it("lists a document a request names next to the owner's own documents", async () => {
    mockFetch([...shared(), { path: listPath, body: { items: [documentRow()] } }, { path: `${docsPath}/${ids.document}`, body: documentDetail() }]);
    const linked = [{ documentId: ids.document2, title: "The plan", request: interaction(), subject: null, waits: false }];
    renderWithProviders(<DocumentsPanel ownerKind="task" ownerId={ids.task1} layout="narrow" linked={linked} />, { company: company() });
    expect(await screen.findByRole("button", { name: "The plan" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: documentRow().title })).toBeInTheDocument();
  });

  it("lists an attached document of another owner with the label Attached, also when it is the only one", async () => {
    mockFetch([...shared(), { path: listPath, body: { items: [] } }, { path: `${docsPath}/${ids.document2}`, body: documentDetail({ id: ids.document2, title: "Style guide" }) }]);
    const attached = [{ id: ids.document2, key: "style-guide", title: "Style guide", chars: 12000, changedOn: "2026-11-20", addedBy: { kind: "agent" as const, id: ids.writer } }];
    renderWithProviders(<DocumentsPanel ownerKind="task" ownerId={ids.task1} layout="narrow" attached={attached} />, { company: company() });
    const entry = await screen.findByRole("button", { name: "Style guide Attached" });
    expect(entry).toHaveAttribute("aria-current", "true");
    expect(screen.queryByText("No documents yet")).not.toBeInTheDocument();
  });

  it("says what to write first when the owner has no documents", async () => {
    mockFetch([...shared(), { path: listPath, body: { items: [] } }]);
    panel();
    expect(await screen.findByText("No documents yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New document" })).toBeInTheDocument();
  });

  it("creates a document with a derived key as revision 1 by the operator", async () => {
    const user = userEvent.setup();
    const docs: DocumentRow[] = [];
    const created = documentDetail({
      id: ids.document2,
      key: "fact-sheet",
      title: "Fact sheet",
      currentRevisionId: ids.revision2,
      currentRevision: revision({ id: ids.revision2, documentId: ids.document2, body: "# Facts" }),
    });
    const calls = mockFetch([
      ...shared(),
      { path: listPath, body: () => ({ items: docs }) },
      {
        method: "POST",
        path: docsPath,
        body: () => {
          docs.push(documentRow({ id: ids.document2, key: "fact-sheet", title: "Fact sheet", currentRevisionId: ids.revision2 }));
          return created;
        },
      },
      { path: `${docsPath}/${ids.document2}`, body: created },
    ]);
    panel();
    await user.click(await screen.findByRole("button", { name: "New document" }));
    const dialog = await screen.findByRole("dialog", { name: "New document" });
    await user.type(within(dialog).getByLabelText("Title"), "Fact sheet");
    expect(within(dialog).getByLabelText("Key")).toHaveValue("fact-sheet");
    await user.type(within(dialog).getByLabelText("Body"), "# Facts");
    await user.click(within(dialog).getByRole("button", { name: "Create document" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Fact sheet created"));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ ownerKind: "task", ownerId: ids.task1, title: "Fact sheet", key: "fact-sheet", body: "# Facts" });
    expect(await screen.findByRole("heading", { name: "Fact sheet" })).toBeInTheDocument();
    expect(await screen.findByText("Revision 1")).toBeInTheDocument();
    expect(await screen.findByText("by Local Operator")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("markdown")).toHaveTextContent("# Facts"));
  });

  it("saves a new revision with its summary and lists both revisions with their authors", async () => {
    const user = userEvent.setup();
    const revised = documentDetail({
      currentRevisionId: ids.revision2,
      currentRevision: revision({ id: ids.revision2, revisionNumber: 2, body: "# Script v2", summary: "tightened", author: { kind: "agent", id: ids.writer } }),
    });
    let detail = documentDetail(); // stateful: the invalidation after the PUT refetches the detail
    const calls = mockFetch([
      ...shared(),
      { path: listPath, body: { items: [documentRow()] } },
      { path: `${docsPath}/${ids.document}`, body: () => detail },
      {
        method: "PUT",
        path: `${docsPath}/${ids.document}`,
        body: () => {
          detail = revised;
          return revised;
        },
      },
      {
        path: `${docsPath}/${ids.document}/revisions`,
        body: { items: [revisionSummary(), revisionSummary({ id: ids.revision2, revisionNumber: 2, summary: "tightened", author: { kind: "agent", id: ids.writer } })] },
      },
    ]);
    panel();
    expect(await screen.findByTestId("markdown")).toHaveTextContent("Hook first");
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const body = screen.getByLabelText("Body");
    await user.clear(body);
    await user.type(body, "# Script v2");
    await user.type(screen.getByLabelText("Revision summary"), "tightened");
    await user.click(screen.getByRole("button", { name: "Save revision" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Revision 2 saved"));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({ body: "# Script v2", summary: "tightened" });
    expect(await screen.findByText("Revision 2")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("markdown")).toHaveTextContent("# Script v2"));

    await user.click(screen.getByRole("button", { name: "History" }));
    const history = await screen.findByRole("list", { name: "History" });
    const rows = within(history).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("Revision 2");
    expect(rows[0]).toHaveTextContent("by Wren Ito");
    expect(rows[0]).toHaveTextContent("tightened");
    expect(rows[0]).toHaveTextContent("Current");
    expect(rows[1]).toHaveTextContent("Revision 1");
    expect(rows[1]).toHaveTextContent("by Local Operator");
  });

  it("renames a document without creating a revision", async () => {
    const user = userEvent.setup();
    let detail = documentDetail(); // stateful: the invalidation after the PATCH refetches the detail
    const calls = mockFetch([
      ...shared(),
      { path: listPath, body: { items: [documentRow()] } },
      { path: `${docsPath}/${ids.document}`, body: () => detail },
      {
        method: "PATCH",
        path: `${docsPath}/${ids.document}`,
        body: () => {
          detail = { ...detail, title: "Script v2" };
          return documentRow({ title: "Script v2" });
        },
      },
    ]);
    panel();
    await screen.findByRole("heading", { name: "Script" });
    await user.click(screen.getByRole("button", { name: "Rename" }));
    const input = screen.getByLabelText("Title");
    await user.clear(input);
    await user.type(input, "Script v2{Enter}");
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Document renamed"));
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ title: "Script v2" });
    expect(await screen.findByRole("heading", { name: "Script v2" })).toBeInTheDocument();
    expect(await screen.findByText("Revision 1")).toBeInTheDocument();
  });

  it("deletes the selected document and moves to the next one without requesting the deleted one again", async () => {
    const user = userEvent.setup();
    const second = documentRow({ id: ids.document2, key: "fact-sheet", title: "Fact sheet", currentRevisionId: ids.revision2 });
    let docs = [documentRow(), second]; // stateful: the invalidation after the DELETE refetches the list
    const calls = mockFetch([
      ...shared(),
      { path: listPath, body: () => ({ items: docs }) },
      { path: `${docsPath}/${ids.document}`, body: documentDetail() },
      { path: `${docsPath}/${ids.document2}`, body: documentDetail({ ...second, currentRevision: revision({ id: ids.revision2, documentId: ids.document2, body: "# Facts" }) }) },
      {
        method: "DELETE",
        path: `${docsPath}/${ids.document}`,
        body: () => {
          docs = docs.filter((doc) => doc.id !== ids.document);
          return undefined;
        },
      },
    ]);
    panel();
    await screen.findByRole("heading", { name: "Script" });
    await user.click(screen.getByRole("button", { name: "Delete document" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Script?" });
    await user.click(within(dialog).getByRole("button", { name: "Delete document" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Script deleted"));
    expect(await screen.findByRole("heading", { name: "Fact sheet" })).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.method === "GET" && c.url === listPath)).toHaveLength(2));
    expect(calls.filter((c) => c.method === "GET" && c.url === `${docsPath}/${ids.document}`)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Script" })).toBeNull();
  });

  it("shows an older revision read-only and returns to the current one", async () => {
    const user = userEvent.setup();
    const current = documentDetail({ currentRevisionId: ids.revision2, currentRevision: revision({ id: ids.revision2, revisionNumber: 2, body: "# Script v2" }) });
    mockFetch([
      ...shared(),
      { path: listPath, body: { items: [documentRow({ currentRevisionId: ids.revision2 })] } },
      { path: `${docsPath}/${ids.document}`, body: current },
      { path: `${docsPath}/${ids.document}/revisions`, body: { items: [revisionSummary(), revisionSummary({ id: ids.revision2, revisionNumber: 2 })] } },
      { path: `${docsPath}/${ids.document}/revisions/1`, body: revision() },
    ]);
    panel();
    expect(await screen.findByTestId("markdown")).toHaveTextContent("# Script v2");
    await user.click(screen.getByRole("button", { name: "History" }));
    await user.click(await screen.findByRole("button", { name: /Revision 1/ }));
    expect(await screen.findByText("Viewing revision 1")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("markdown")).toHaveTextContent("Hook first")); // a skeleton stands in while revision 1 loads
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to current" }));
    await waitFor(() => expect(screen.getByTestId("markdown")).toHaveTextContent("# Script v2"));
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
  });
});
