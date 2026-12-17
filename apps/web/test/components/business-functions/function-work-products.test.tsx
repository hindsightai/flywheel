import { publishedOutcome, workProductItem } from "@/components/work-products/test-fixtures";
import { lifecycleCounts } from "../../../src/components/business-functions/function-work-products";

/** The box on the function page: in progress, waiting on you, and done in the last 7 days. */
describe("lifecycleCounts", () => {
  const now = Date.parse("2026-11-20T12:00:00.000Z");

  it("counts a work product that went out as done, and a stopped one as neither in progress nor done", () => {
    const out = workProductItem({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a01", sentOutAt: "2026-11-19T12:00:00.000Z" });
    const stopped = workProductItem({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a02", closedAt: "2026-11-20T00:18:29.000Z", stopReason: "Our page already ranks 1." });
    const open = workProductItem({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e9a03" });
    expect(lifecycleCounts([out, stopped, open], now)).toEqual([expect.objectContaining({ inFlight: 1, doneThisWeek: 1 })]);
  });
});

it("keeps the manual handoff in flight and counts the publication in its confirmed week", () => {
  const published = publishedOutcome("2026-11-19T12:00:00.000Z");
  const handed = workProductItem({
    sentOutAt: "2026-11-01T12:00:00.000Z",
    flags: { waitingOnYou: true, blocked: false, blockedReason: null },
    outcome: { ...published, status: "handed_over", completedAt: null, open: true },
  });
  const released = workProductItem({ sentOutAt: handed.sentOutAt, outcome: published });
  expect(lifecycleCounts([handed, released], Date.parse("2026-11-20T12:00:00.000Z")))
    .toEqual([expect.objectContaining({ inFlight: 1, waitingOnYou: 1, doneThisWeek: 1 })]);
});
