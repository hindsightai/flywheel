import { rateLine } from "../../../src/components/catalog/solution-lines";

/** The phrases as `en.json` writes them, so the test reads the words a person reads. */
const say = (key: string, values: Record<string, unknown> = {}): string => {
  if (key === "rateADay") return `${values.count} a day`;
  if (key === "rateAWeek") return `${values.count} a week`;
  if (key === "rateAMonth") return `${values.count} a month`;
  return `${values.count} every ${values.hours} hours`;
};

describe("rateLine", () => {
  it("names a day, a week and a month, and counts the hours of any other period", () => {
    expect(rateLine(say, 1, 1_440)).toBe("1 a day");
    expect(rateLine(say, 3, 10_080)).toBe("3 a week");
    expect(rateLine(say, 2, 43_200)).toBe("2 a month");
    expect(rateLine(say, 2, 4_320)).toBe("2 every 72 hours");
  });
});
