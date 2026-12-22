import { readingOfRequest } from "../../src/services/waiting";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f41";
const approve = (rest: object) => readingOfRequest("approve", { title: "Approve it", ...rest });

describe("readingOfRequest", () => {
  it("names the plan's document and keeps a plan out of Approve all", () => {
    expect(approve({ effect: { kind: "accept_plan", businessFunctionId: ID, documentId: ID, revisionId: ID } })).toEqual({ readFirst: true, reads: "plan", documentId: ID });
  });

  it("keeps a hire out of Approve all, because a hire starts spending", () => {
    expect(approve({ effect: { kind: "hire_agent", agentId: ID } })).toEqual({ readFirst: true, reads: "hire", documentId: null });
  });

  it("lets a deliverable stay in Approve all, as the mock draws it", () => {
    expect(approve({ effect: { kind: "send_out", taskId: ID } })).toEqual({ readFirst: false, reads: "deliverable", documentId: null });
  });

  it("names a document a request asks a person to read", () => {
    expect(approve({ subject: { kind: "document", title: "Pricing", body: "Text", documentId: ID } })).toEqual({ readFirst: false, reads: "document", documentId: ID });
  });

  it("reads a held tool call as an action", () => {
    const subject = { kind: "tool_call", toolName: "notion__create_page", connectionName: "Notion", argumentsPreview: [], riskLevel: "write" };
    expect(approve({ effect: { kind: "run_tool_call", toolActionRequestId: ID }, subject })).toEqual({ readFirst: false, reads: "action", documentId: null });
  });

  it("names nothing to read for a request with no words", () => {
    expect(approve({})).toEqual({ readFirst: false, reads: null, documentId: null });
    expect(approve({ subject: { kind: "unrenderable" } })).toEqual({ readFirst: false, reads: null, documentId: null });
  });

  it("keeps an unreadable request out of Approve all", () => {
    expect(readingOfRequest("approve", { title: "" })).toEqual({ readFirst: true, reads: null, documentId: null });
  });

  it("names nothing to read for a request to answer", () => {
    expect(readingOfRequest("questions", { questions: [] })).toEqual({ readFirst: false, reads: null, documentId: null });
  });
});

it.each([{kind:"set_goal",change:null},{kind:"decide_goal",status:"met"}])("names $kind without inferring it from the title", change => {
  const ask = {...change, agentId:ID, reason:"Check the target"};
  const effect = {...ask,businessFunctionId:ID,goalId:ID,asks:[ask]};
  expect(approve({effect, detail:"Please review."})).toEqual({readFirst:false,reads:"goal",documentId:null});
});
