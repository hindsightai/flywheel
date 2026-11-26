import { interaction } from "@test/fixtures";
import { requestedDocuments, requestToReadFirst } from "../../src/lib/requested-documents";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f71";
const plan = (overrides: Parameters<typeof interaction>[0] = {}) =>
  interaction({
    kind: "approve",
    title: "Accept the plan",
    payload: { title: "Accept the plan", effect: { kind: "accept_plan", businessFunctionId: ID, documentId: ID, revisionId: ID }, subject: { kind: "plan", businessFunctionId: ID, documentId: ID, revisionNumber: 2, title: "Plan", body: "Words", previousBody: null } },
    ...overrides,
  });

describe("requestedDocuments", () => {
  it("names the document of a plan request, by the title the request holds", () => {
    expect(requestedDocuments([plan()])).toEqual([expect.objectContaining({ documentId: ID, title: "Plan", waits: true })]);
  });

  it("keeps naming the document after the person decides, so the task still lists it", () => {
    expect(requestedDocuments([plan({ status: "accepted" })])).toEqual([expect.objectContaining({ documentId: ID, waits: false })]);
    expect(requestToReadFirst([plan({ status: "accepted" })])).toBeNull();
  });

  it("leaves a deliverable and a preview to the review page", () => {
    const subject = { kind: "document", title: "A page", body: "Words", previousBody: null, documentId: ID };
    expect(requestedDocuments([interaction({ kind: "approve", payload: { title: "Send it", effect: { kind: "send_out", taskId: ID }, subject } })])).toEqual([]);
    expect(requestedDocuments([interaction({ kind: "approve", payload: { title: "Look", previewWorkProductId: ID, previewCommit: "a", subject } })])).toEqual([]);
  });

  it("names a document an approve request asks a person to read", () => {
    const subject = { kind: "document", title: "A page", body: "Words", previousBody: null, documentId: ID };
    expect(requestToReadFirst([interaction({ kind: "approve", payload: { title: "Read it", subject } })])?.documentId).toBe(ID);
  });

  it("names nothing for a question", () => {
    expect(requestedDocuments([interaction()])).toEqual([]);
  });
});
