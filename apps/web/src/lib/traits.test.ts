import { businessFunction, caseFunction, invoice, withTrait } from "@/components/teams/test-fixtures";
import { byWaitingTime, listsAsRows, reviewsItsOutput, showsGallery, waitingOn, waitingSince, waitsOutside } from "./traits";

describe("the trait readers", () => {
  it("answers each trait from the function, and false for a task under no function", () => {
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

  /** The party and the date are the task's own fields. A block is our word for something we did. */
  it("names who the work waits on", () => {
    expect(waitingOn(invoice())).toEqual({ who: "Trellis Foods accounts payable", since: "2026-10-20T09:00:00.000Z" });
  });

  it("names nobody when no party holds the work, whatever its block says", () => {
    expect(waitingOn(invoice({ waitingOn: null, waitingSince: null }))).toBeNull();
    const blocked = invoice({ waitingOn: null, waitingSince: null, status: "blocked", blockedReason: { code: "agent_blocked", params: { detail: "Trellis Foods has the invoice." }, since: "2026-10-20T09:00:00.000Z" } });
    expect(waitingOn(blocked)).toBeNull();
  });

  it("reads the wait from the stored date, then the stage, then the last change", () => {
    expect(waitingSince(invoice())).toBe("2026-10-20T09:00:00.000Z");
    expect(waitingSince(invoice({ waitingOn: null, waitingSince: null, enteredStageAt: "2026-10-21T09:00:00.000Z" }))).toBe("2026-10-21T09:00:00.000Z");
    expect(waitingSince(invoice({ waitingOn: null, waitingSince: null, enteredStageAt: null, updatedAt: "2026-10-26T09:00:00.000Z" }))).toBe("2026-10-26T09:00:00.000Z");
  });

  it("puts the longest wait first", () => {
    const young = invoice({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e7f37", waitingSince: "2026-10-27T09:00:00.000Z" });
    const old = invoice();
    expect(byWaitingTime([young, old], (item) => item).map((item) => item.id)).toEqual([old.id, young.id]);
  });
});
