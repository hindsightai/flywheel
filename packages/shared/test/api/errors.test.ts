import { ApiErrorCode } from "../../src/api/errors";

describe("the list of error codes", () => {
  it.each(["built_in_skill", "skill_of_a_stage"])("holds %s, a code of a skill refusal", (code) => {
    expect(ApiErrorCode.safeParse(code).success).toBe(true);
  });
});
