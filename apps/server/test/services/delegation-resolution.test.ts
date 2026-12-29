import { expect, it } from "vitest";
import { resolveDelegation } from "../../src/services/delegation";

const root = { callerId: "root", pendingChoice: true };
it("requires ordinary specialist answers on the pending root", () => {
  expect(resolveDelegation(root, {})).toEqual({ parentTaskId: "root", returnMode: "parent" });
  for (const input of [{ parentTaskId: null }, { returnMode: "record" as const }, { parentTaskId: "other" }])
    expect(resolveDelegation(root, input)).toMatchObject({ conflict: expect.stringContaining("independenceReason") });
});
it("detaches only explicitly independent records", () => {
  expect(resolveDelegation(root, { returnMode: "record", independenceReason: "Unrelated audit" }))
    .toEqual({ parentTaskId: null, returnMode: "record" });
  expect(resolveDelegation(root, { returnMode: "record", independenceReason: " " })).toHaveProperty("conflict");
});
it("preserves legacy null, plan, stage, and late answer routing", () => {
  const caller = { callerId: "task" };
  const standalone = { parentTaskId: null, returnMode: "record" };
  expect(resolveDelegation(caller, { parentTaskId: null })).toEqual(standalone);
  expect(resolveDelegation({ ...caller, plan: true }, {})).toEqual(standalone);
  expect(resolveDelegation({ ...caller, lateAnswer: true }, {})).toEqual({ ...standalone, parentTaskId: "task" });
  expect(resolveDelegation({ ...root, stageStep: true }, {})).toEqual({ ...standalone, parentTaskId: "root" });
  expect(resolveDelegation({ ...root, nextStage: true }, {})).toEqual(standalone);
});
