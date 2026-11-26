import { utcWindow } from "../../src/domain/windows";

describe("utcWindow", () => {
  const now = new Date("2026-10-21T15:30:00.000Z"); // a Wednesday
  it("day is the UTC calendar day", () => {
    expect(utcWindow("day", now)).toEqual({ start: new Date("2026-10-21T00:00:00.000Z"), end: new Date("2026-10-22T00:00:00.000Z") });
  });
  it("week starts on Monday 00:00 UTC", () => {
    expect(utcWindow("week", now)).toEqual({ start: new Date("2026-10-19T00:00:00.000Z"), end: new Date("2026-10-26T00:00:00.000Z") });
    expect(utcWindow("week", new Date("2026-10-18T23:59:59.000Z")).start).toEqual(new Date("2026-10-12T00:00:00.000Z"));
  });
  it("month is the UTC calendar month and rolls over December", () => {
    expect(utcWindow("month", now)).toEqual({ start: new Date("2026-10-01T00:00:00.000Z"), end: new Date("2026-11-01T00:00:00.000Z") });
    expect(utcWindow("month", new Date("2026-12-31T12:00:00.000Z")).end).toEqual(new Date("2027-01-01T00:00:00.000Z"));
  });
});
