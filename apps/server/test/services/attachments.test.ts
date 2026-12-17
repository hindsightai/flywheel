import { describe, expect, it } from "vitest";
import { RangeNotSatisfiableError } from "../../src/errors";
import { parseByteRange } from "../../src/services/attachments";

/**
 * A `<video>` element seeks by asking for a byte range, so these rules are what make a 250 MB video playable.
 * The three answers are different on purpose: no range serves the whole file, a range serves a 206, and a throw
 * is a 416.
 */
describe("parseByteRange", () => {
  it("serves the whole file when there is no range to serve", () => {
    expect(parseByteRange(null, 100)).toBeNull();
    expect(parseByteRange(undefined, 100)).toBeNull();
    expect(parseByteRange("", 100)).toBeNull();
  });

  it("reads a range with both ends", () => {
    expect(parseByteRange("bytes=0-9", 100)).toEqual({ start: 0, end: 9 });
    expect(parseByteRange("bytes=10-19", 100)).toEqual({ start: 10, end: 19 });
    expect(parseByteRange(" bytes=10-19 ", 100)).toEqual({ start: 10, end: 19 });
  });

  /** What a player sends after a seek: everything from here on. */
  it("reads an open-ended range as the rest of the file", () => {
    expect(parseByteRange("bytes=1000-", 4096)).toEqual({ start: 1000, end: 4095 });
    expect(parseByteRange("bytes=0-", 4096)).toEqual({ start: 0, end: 4095 });
  });

  /** How a player reads a trailing index. */
  it("reads a suffix range as the last bytes", () => {
    expect(parseByteRange("bytes=-500", 4096)).toEqual({ start: 3596, end: 4095 });
    // More than the file holds is the whole file, not a refusal.
    expect(parseByteRange("bytes=-9000", 4096)).toEqual({ start: 0, end: 4095 });
  });

  it("clamps an end past the last byte rather than refusing it", () => {
    expect(parseByteRange("bytes=90-9000", 100)).toEqual({ start: 90, end: 99 });
  });

  it("refuses a range outside the file", () => {
    expect(() => parseByteRange("bytes=100-200", 100)).toThrow(RangeNotSatisfiableError);
    expect(() => parseByteRange("bytes=0-0", 0)).toThrow(RangeNotSatisfiableError);
    expect(() => parseByteRange("bytes=50-10", 100)).toThrow(RangeNotSatisfiableError);
    expect(() => parseByteRange("bytes=-0", 100)).toThrow(RangeNotSatisfiableError);
  });

  it("refuses a byte range it cannot read", () => {
    for (const header of ["bytes=abc", "bytes=-", "bytes=", "bytes=1-2-3", "bytes=1.5-2"]) {
      expect(() => parseByteRange(header, 100), header).toThrow(RangeNotSatisfiableError);
    }
  });

  /** RFC 7233: a server ignores a range unit it does not understand, and this product serves one part per response. */
  it("ignores a unit it does not understand, and more than one range", () => {
    expect(parseByteRange("items=0-9", 100)).toBeNull();
    expect(parseByteRange("bytes=0-9,20-29", 100)).toBeNull();
  });

  it("says how long the file is, so a caller can say what it should have asked for", () => {
    try {
      parseByteRange("bytes=500-600", 100);
      expect.unreachable("that range is outside the file");
    } catch (err) {
      expect(err).toBeInstanceOf(RangeNotSatisfiableError);
      expect((err as RangeNotSatisfiableError).totalBytes).toBe(100);
    }
  });
});
