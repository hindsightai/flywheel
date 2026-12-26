import { it, expect } from "vitest";
import { classifyOrigin } from "../../src/repos/assignment-origin";
import { parseReview } from "../../src/repos/assignment-review";

it("recognizes recipient corrections without treating every direct task as commissioned", () => {
  expect(classifyOrigin({},true)).toBe("correction");
  expect(classifyOrigin({directAssignment:true},false)).toBe("legacy-direct");
  expect(classifyOrigin({assignmentMode:"delivery-v1",directAssignment:true},false)).toBe("commissioned");
  expect(() => classifyOrigin({assignmentMode:"invalid"},true)).toThrow();
});

it("rejects malformed stored review data at the read boundary", () => {
  for(const body of ["{","null",'{"status":"accepted"}']) expect(() => parseReview(body)).toThrow(/review/i);
});
