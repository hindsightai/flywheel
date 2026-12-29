import { it, expect } from "vitest";
import { parseReview } from "../../src/repos/assignment-review";

it("rejects malformed stored review data at the read boundary", () => {
  for(const body of ["{","null",'{"status":"accepted"}']) expect(() => parseReview(body)).toThrow(/review/i);
});
