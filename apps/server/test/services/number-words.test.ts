import { numberWords, valueWords } from "../../src/services/number-words";

describe("numberWords", () => {
  it("gives a number with at most two decimals", () => {
    expect(numberWords(12.345)).toBe("12.35");
    expect(numberWords(120)).toBe("120");
  });
});

describe("valueWords", () => {
  it("gives each value the unit of its measure", () => {
    expect(valueWords(50, "percent")).toBe("50%");
    expect(valueWords(12.345, "percent")).toBe("12.35%");
    expect(valueWords(125_000, "money_cents")).toBe("$1,250.00");
    expect(valueWords(90, "seconds")).toBe("90 seconds");
    expect(valueWords(1, "seconds")).toBe("1 second");
    expect(valueWords(22_140, "count")).toBe("22,140");
    expect(valueWords(1, "yes_no")).toBe("yes");
    expect(valueWords(0, "yes_no")).toBe("no");
  });
});
