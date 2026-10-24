import { Finding, FindingCreate } from "./findings";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";
const NOW = "2026-10-24T12:00:00.000Z";

describe("FindingCreate", () => {
  it("takes a statement, what it applies to, and a confidence, and leaves the date to the server", () => {
    expect(FindingCreate.parse({ statement: "The Partner Program needs 1,000 subscribers and 4,000 watch hours", appliesTo: "YouTube monetisation", confidence: 5 })).toEqual({
      statement: "The Partner Program needs 1,000 subscribers and 4,000 watch hours",
      appliesTo: "YouTube monetisation",
      confidence: 5,
    });
  });

  it("rejects a confidence outside one to five, and a fraction: it is a judgement, not a probability", () => {
    const base = { statement: "Outdoor RPM runs four to seven dollars", appliesTo: "Ad revenue" };
    for (const confidence of [0, 6, -1, 2.5]) expect(FindingCreate.safeParse({ ...base, confidence }).success, String(confidence)).toBe(false);
  });

  it("rejects an empty statement, an empty applies-to, and a source that is not a url", () => {
    const base = { statement: "Outdoor RPM runs four to seven dollars", appliesTo: "Ad revenue", confidence: 3 };
    expect(FindingCreate.safeParse({ ...base, statement: "   " }).success).toBe(false);
    expect(FindingCreate.safeParse({ ...base, appliesTo: "" }).success).toBe(false);
    expect(FindingCreate.safeParse({ ...base, sourceUrl: "not a url" }).success).toBe(false);
    expect(FindingCreate.parse({ ...base, sourceUrl: "https://support.google.com/youtube/answer/72857" }).sourceUrl).toBe("https://support.google.com/youtube/answer/72857");
  });

  it("names the finding it replaces and the date it was read, when the refresh routine records one", () => {
    const parsed = FindingCreate.parse({ statement: "The threshold is unchanged", appliesTo: "YouTube monetisation", confidence: 5, retrievedAt: NOW, supersedesId: ID });
    expect(parsed.supersedesId).toBe(ID);
    expect(parsed.retrievedAt).toBe(NOW);
    expect(FindingCreate.safeParse({ statement: "x", appliesTo: "y", confidence: 1, retrievedAt: "2026-10-24" }).success).toBe(false);
  });
});

describe("Finding", () => {
  it("reads back with no source page and nothing superseding it", () => {
    const parsed = Finding.parse({
      id: ID,
      companyId: ID,
      statement: "The Boss wants the channel to pay for itself by April",
      sourceUrl: "",
      sourceDocumentId: null,
      appliesTo: "The objective",
      retrievedAt: NOW,
      confidence: 4,
      establishedBy: { kind: "agent", id: ID },
      supersededById: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(parsed.supersededById).toBeNull();
    expect(parsed.establishedBy?.kind).toBe("agent");
  });
});
