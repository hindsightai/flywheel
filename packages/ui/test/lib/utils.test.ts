import { cn, formatCompact } from "../../src/lib/utils";

describe("cn", () => {
  it("merges tailwind classes with the later one winning", () => {
    expect(cn("p-2", "p-4")).toBe("p-4");
    expect(cn("text-foreground", undefined, null)).toBe("text-foreground");
  });
});

describe("formatCompact", () => {
  it("abbreviates per the design spec", () => {
    expect(formatCompact(432)).toBe("432");
    expect(formatCompact(4300)).toBe("4.3k");
    expect(formatCompact(342_000)).toBe("342k");
    expect(formatCompact(1_200_000)).toBe("1.2M");
    expect(formatCompact(999_000_000)).toBe("999M");
    expect(formatCompact(null)).toBe("0");
  });

  it("promotes to the next unit when rounding would reach 1000", () => {
    expect(formatCompact(999_950)).toBe("1M");
    expect(formatCompact(999_999_999)).toBe("1B");
    expect(formatCompact(999.95)).toBe("1k");
    expect(formatCompact(950_000)).toBe("950k");
    expect(formatCompact(1_050)).toBe("1.1k");
    expect(formatCompact(-4300)).toBe("-4.3k");
  });
});
