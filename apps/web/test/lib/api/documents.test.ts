import { api, documentDetail, ids, revisionSummary } from "@test/fixtures";
import { mockFetch } from "@test/mock-fetch";
import { createDocument, fetchDocuments, fetchRevision, fetchRevisions, reviseDocument } from "../../../src/lib/api/documents";

const base = api(`/companies/${ids.company}/documents`);

describe("documents client", () => {
  it("lists by owner with both query keys and creates with the owner in the body", async () => {
    const calls = mockFetch([
      { path: `${base}?ownerKind=task&ownerId=${ids.task1}`, body: { items: [documentDetail()] } },
      { method: "POST", path: base, body: documentDetail() },
    ]);
    const list = await fetchDocuments(ids.company, { ownerKind: "task", ownerId: ids.task1 });
    expect(list[0]?.key).toBe("script");
    const created = await createDocument(ids.company, { ownerKind: "task", ownerId: ids.task1, title: "Script", key: "script", body: "# Script" });
    expect(created.currentRevision.revisionNumber).toBe(1);
    expect(calls[1]?.body).toEqual({ ownerKind: "task", ownerId: ids.task1, title: "Script", key: "script", body: "# Script" });
  });

  it("revises with PUT and reads revisions and one revision by number", async () => {
    const calls = mockFetch([
      { method: "PUT", path: `${base}/${ids.document}`, body: documentDetail() },
      { path: `${base}/${ids.document}/revisions`, body: { items: [revisionSummary(), revisionSummary({ id: ids.revision2, revisionNumber: 2, summary: "tightened" })] } },
      { path: `${base}/${ids.document}/revisions/2`, body: { ...documentDetail().currentRevision, id: ids.revision2, revisionNumber: 2, body: "v2" } },
    ]);
    await reviseDocument(ids.company, ids.document, { body: "v2", summary: "tightened" });
    expect(calls[0]).toMatchObject({ method: "PUT", body: { body: "v2", summary: "tightened" } });
    const revisions = await fetchRevisions(ids.company, ids.document);
    expect(revisions.map((r) => r.revisionNumber)).toEqual([1, 2]);
    expect((await fetchRevision(ids.company, ids.document, 2)).body).toBe("v2");
  });
});
