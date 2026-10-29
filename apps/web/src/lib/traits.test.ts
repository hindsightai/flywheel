import { businessFunction, caseFunction, invoice, withTrait } from "@/components/teams/test-fixtures";
import { byWaitingTime, listsAsRows, reviewsItsOutput, showsGallery, waitingOn, waitingSince, waitsOutside } from "./traits";

describe("the trait readers", () => {
  it("answers each trait from the function, and false for a work item under no function", () => {
    expect(reviewsItsOutput(businessFunction())).toBe(true);
    expect(reviewsItsOutput(caseFunction())).toBe(false);
    expect(listsAsRows(caseFunction())).toBe(true);
    expect(listsAsRows(businessFunction())).toBe(false);
    expect(waitsOutside(caseFunction())).toBe(true);
    expect(waitsOutside(businessFunction())).toBe(false);
    expect(reviewsItsOutput(null)).toBe(false);
    expect(listsAsRows(null)).toBe(false);
    expect(waitsOutside(null)).toBe(false);
  });

  /** Two answers, and both must be yes. The trait alone takes the gallery away from a function that still declares a type. */
  it("draws a gallery only for a function that reviews its output and sends something out", () => {
    expect(showsGallery(businessFunction())).toBe(true);
    expect(showsGallery(withTrait(businessFunction(), "reviewableOutput", false))).toBe(false);
    expect(showsGallery(caseFunction())).toBe(false);
  });

  it("names who the work waits on, from the oldest open stop", () => {
    expect(waitingOn(invoice())).toEqual({ who: "Trellis Foods accounts payable", detail: "They have the invoice.", since: "2026-10-20T09:00:00.000Z" });
  });

  it("names nobody when every stop is cleared, or when none says who", () => {
    const cleared = invoice({ blockers: [{ id: invoice().blockers[0]!.id, cause: "Trellis Foods accounts payable", detail: "", since: "2026-10-20T09:00:00.000Z", resolvedAt: "2026-10-22T09:00:00.000Z", createdBy: null }] });
    expect(waitingOn(cleared)).toBeNull();
    expect(waitingOn(invoice({ blockers: [] }))).toBeNull();
  });

  it("reads the wait from the oldest of the stop and the stage, so a stop set late does not shorten it", () => {
    expect(waitingSince(invoice())).toBe("2026-10-20T09:00:00.000Z");
    expect(waitingSince(invoice({ blockers: [], enteredStageAt: "2026-10-21T09:00:00.000Z" }))).toBe("2026-10-21T09:00:00.000Z");
    expect(waitingSince(invoice({ blockers: [], enteredStageAt: null, updatedAt: "2026-10-26T09:00:00.000Z" }))).toBe("2026-10-26T09:00:00.000Z");
  });

  it("puts the longest wait first", () => {
    const young = invoice({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f37", blockers: [], enteredStageAt: "2026-10-27T09:00:00.000Z" });
    const old = invoice();
    expect(byWaitingTime([young, old], (item) => item).map((item) => item.id)).toEqual([old.id, young.id]);
  });
});
