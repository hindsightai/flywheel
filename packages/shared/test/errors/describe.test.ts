import { describeError } from "../../src/errors/describe";

describe("describeError", () => {
  it("surfaces the cause behind undici's generic fetch failed", () => {
    const err = new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:8888") });
    expect(describeError(err)).toBe("connect ECONNREFUSED 127.0.0.1:8888");
  });

  it("joins the errors of an AggregateError", () => {
    const err = new TypeError("fetch failed", {
      cause: new AggregateError([Object.assign(new Error(""), { code: "ECONNREFUSED" }), new Error("ENETUNREACH")], ""),
    });
    expect(describeError(err)).toBe("ECONNREFUSED; ENETUNREACH");
  });
});
