import { ACT_KINDS, TASK_STATUSES } from "@hindsight-os/shared";
import messages from "@/messages/en.json";

type Words = Record<string, string>;
const en = messages as unknown as {
  rules: { act: Words };
  interactions: { held: { ruleKind: Words } };
  tasks: { status: Words };
  status: { status: Words };
};

/** A list that misses a key shows the raw key to the person. Each label of the shared lists needs its words. */
describe("words for every label", () => {
  it("has a rules screen label and a held request sentence for every act", () => {
    expect(ACT_KINDS.filter((act) => !en.rules.act[act])).toEqual([]);
    expect(ACT_KINDS.filter((act) => !en.interactions.held.ruleKind[act])).toEqual([]);
  });

  it("has words for every task status in the task list and on the status page", () => {
    expect(TASK_STATUSES.filter((status) => !en.tasks.status[status])).toEqual([]);
    expect(TASK_STATUSES.filter((status) => !en.status.status[status])).toEqual([]);
  });
});
