import { DocumentCreate, DocumentDetail, DocumentPatch, DocumentRevise } from "../../src/api/documents";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

describe("DocumentCreate", () => {
  it("defaults the body, leaves the key optional, and rejects an unknown owner kind", () => {
    expect(DocumentCreate.parse({ ownerKind: "task", ownerId: ID, title: "Script" })).toEqual({ ownerKind: "task", ownerId: ID, title: "Script", body: "" });
    expect(DocumentCreate.parse({ ownerKind: "routine", ownerId: ID, title: "Direction", key: "direction", body: "# Hi", summary: "first" }).key).toBe("direction");
    expect(DocumentCreate.safeParse({ ownerKind: "project", ownerId: ID, title: "x" }).success).toBe(false);
    expect(DocumentCreate.safeParse({ ownerKind: "task", ownerId: ID, title: "x", key: "Bad Key" }).success).toBe(false);
  });
});

describe("DocumentRevise and DocumentPatch", () => {
  it("revise requires a body with an optional summary; patch is title only", () => {
    expect(DocumentRevise.safeParse({}).success).toBe(false);
    expect(DocumentRevise.parse({ body: "v2" })).toEqual({ body: "v2" });
    expect(DocumentRevise.parse({ body: "v2", summary: "tightened intro" }).summary).toBe("tightened intro");
    expect(DocumentPatch.safeParse({ body: "x" }).success).toBe(false);
    expect(DocumentPatch.safeParse({ title: "" }).success).toBe(false);
    expect(DocumentPatch.parse({ title: "New" })).toEqual({ title: "New" });
  });
});

describe("DocumentDetail", () => {
  it("round-trips the document with its current revision and author", () => {
    const d = DocumentDetail.parse({
      id: ID,
      companyId: ID,
      ownerKind: "task",
      ownerId: ID,
      key: "script",
      title: "Script",
      format: "markdown",
      currentRevisionId: ID,
      sourceTrust: null,
      purpose: null,
      maxChars: null,
      createdAt: "2026-10-18T00:00:00.000Z",
      updatedAt: "2026-10-18T00:00:00.000Z",
      currentRevision: { id: ID, companyId: ID, documentId: ID, revisionNumber: 1, body: "# Script", author: { kind: "user", id: ID }, summary: null, createdAt: "2026-10-18T00:00:00.000Z" },
    });
    expect(d.currentRevision.author?.kind).toBe("user");
  });
});
