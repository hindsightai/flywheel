import { documentAnnotations } from "@hindsight-os/db";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DocumentAnnotation } from "@hindsight-os/shared";
import { createCompany } from "../support/fixtures";
import { createTestContext, type TestContext } from "../support/harness";

let ctx: TestContext;
let companyId: string;
let documentId: string;

const BODY = "The standup goes out at nine.\n\nIt names what moved and what did not.";

beforeAll(async () => {
  ctx = await createTestContext({}, { runtime: "manual" });
});
beforeEach(async () => {
  await ctx.reset();
  companyId = (await createCompany(ctx)).id;
  const doc = (await (
    await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "company", ownerId: companyId, key: "brief", title: "Brief", body: BODY })
  ).json()) as { id: string };
  documentId = doc.id;
});

const base = () => `/api/v1/companies/${companyId}/documents/${documentId}`;
const json = async <T>(method: string, path: string, body?: unknown) => (await (await ctx.request(method, `${base()}${path}`, body)).json()) as T;

describe("a thread on a passage", () => {
  it("is created with its first comment, so a thread is never empty", async () => {
    const thread = await json<DocumentAnnotation>("POST", "/annotations", { quote: "goes out at nine", body: "Can we make it half past?" });
    expect(thread).toMatchObject({ quote: "goes out at nine", stale: false, resolvedAt: null });
    expect(thread.comments).toHaveLength(1);
    expect(thread.comments[0]?.body).toBe("Can we make it half past?");
    expect(thread.revisionNumber).toBe(1);
  });

  /** A thread created against a passage that is not there is stale before anybody reads it. */
  it("refuses a passage the document does not contain", async () => {
    expect((await ctx.request("POST", `${base()}/annotations`, { quote: "goes out at noon", body: "?" })).status).toBe(400);
  });

  it("takes replies in order", async () => {
    const thread = await json<DocumentAnnotation>("POST", "/annotations", { quote: "what moved", body: "First" });
    const replied = await json<DocumentAnnotation>("POST", `/annotations/${thread.id}/comments`, { body: "Second" });
    expect(replied.comments.map((comment) => comment.body)).toEqual(["First", "Second"]);
  });

  it("resolves and opens again", async () => {
    const thread = await json<DocumentAnnotation>("POST", "/annotations", { quote: "what moved", body: "Done?" });
    expect((await json<DocumentAnnotation>("PATCH", `/annotations/${thread.id}`, { resolved: true })).resolvedAt).not.toBeNull();
    expect((await json<DocumentAnnotation>("PATCH", `/annotations/${thread.id}`, { resolved: false })).resolvedAt).toBeNull();
  });

  /**
   * The point of quoting rather than pointing.
   *
   * An offset into a body that has been revised anchors nothing. A thread whose passage has gone is kept and
   * says so, because a thread that silently moved to the wrong paragraph is worse than one marked stale.
   */
  it("says a thread is stale once its passage has gone, and keeps it", async () => {
    const thread = await json<DocumentAnnotation>("POST", "/annotations", { quote: "goes out at nine", body: "Keep this" });
    await ctx.request("PUT", base(), { body: "The standup goes out at half past.", summary: "Moved it" });
    const after = (await json<{ items: DocumentAnnotation[] }>("GET", "/annotations")).items;
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ id: thread.id, stale: true, quote: "goes out at nine" });
    // And the revision it was made against is still named, so the reader knows which text it was about.
    expect(after[0]?.revisionNumber).toBe(1);
  });

  /** And it comes back when the passage does: `stale` is read from the body, never stored. */
  it("stops being stale when the passage comes back", async () => {
    await json<DocumentAnnotation>("POST", "/annotations", { quote: "goes out at nine", body: "Keep this" });
    await ctx.request("PUT", base(), { body: "Changed entirely." });
    expect((await json<{ items: DocumentAnnotation[] }>("GET", "/annotations")).items[0]?.stale).toBe(true);
    await ctx.request("PUT", base(), { body: BODY });
    expect((await json<{ items: DocumentAnnotation[] }>("GET", "/annotations")).items[0]?.stale).toBe(false);
  });

  it("deletes a thread and its comments", async () => {
    const thread = await json<DocumentAnnotation>("POST", "/annotations", { quote: "what moved", body: "Never mind" });
    expect((await ctx.request("DELETE", `${base()}/annotations/${thread.id}`)).status).toBe(204);
    expect((await json<{ items: DocumentAnnotation[] }>("GET", "/annotations")).items).toEqual([]);
  });

  it("is not reachable through another company", async () => {
    const thread = await json<DocumentAnnotation>("POST", "/annotations", { quote: "what moved", body: "Mine" });
    const other = (await createCompany(ctx, { name: "Elsewhere", slug: "elsewhere" })).id;
    expect((await ctx.request("GET", `/api/v1/companies/${other}/documents/${documentId}/annotations/${thread.id}`)).status).toBe(404);
  });
});

describe("a routine's own documents", () => {
  /** Routines own documents like anything else, which is why they need no document table of their own. */
  it("hang off the routine, with revisions and threads", async () => {
    const routine = (await (
      await ctx.request("POST", `/api/v1/companies/${companyId}/routines`, { name: "Standup", taskTitle: "Standup {date}" })
    ).json()) as { id: string };
    const doc = (await (
      await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "routine", ownerId: routine.id, key: "notes", title: "How it works", body: "Read the board first." })
    ).json()) as { id: string };
    const thread = (await (
      await ctx.request("POST", `/api/v1/companies/${companyId}/documents/${doc.id}/annotations`, { quote: "the board", body: "Which board?" })
    ).json()) as DocumentAnnotation;
    expect(thread.stale).toBe(false);
  });

  it("refuses a document owned by a routine that does not exist", async () => {
    const res = await ctx.request("POST", `/api/v1/companies/${companyId}/documents`, { ownerKind: "routine", ownerId: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f99", key: "notes", title: "x", body: "y" });
    expect(res.status).toBe(404);
  });
});

it("keeps a removed duplicate passage stale even when the other occurrence retains identical context", async () => {
  const duplicate = "Two copies. Same claim. Two copies. Same claim. Two copies.";
  const source = await ctx.services.documents.revise(companyId, documentId, { body: duplicate }, { kind: "user", id: ctx.operator.id });
  const thread = await json<DocumentAnnotation>("POST", "/annotations", { quote: "Same claim.", body: "Check the second occurrence." });
  const start = duplicate.lastIndexOf(thread.quote);
  await ctx.db.update(documentAnnotations).set({ anchor: {
    start, end: start + thread.quote.length, prefix: "copies. ", suffix: " Two", source: "original", detached: false,
  } }).where(eq(documentAnnotations.id, thread.id));
  expect(source.currentRevisionId).toBeTruthy();
  expect((await json<DocumentAnnotation>("GET", "/annotations/" + thread.id)).stale).toBe(false);
  await ctx.services.documents.revise(companyId, documentId, { body: "Two copies. Same claim. Two copies." }, { kind: "user", id: ctx.operator.id });
  expect((await json<DocumentAnnotation>("GET", "/annotations/" + thread.id)).stale).toBe(true);
});
