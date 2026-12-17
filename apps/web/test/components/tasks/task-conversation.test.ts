/** @jest-environment node */
import { comment, interaction } from "@test/fixtures";
import { mergeEntries } from "../../../src/components/tasks/task-conversation";

const at = (minute: number) => new Date(Date.UTC(2026, 10, 11, 5, minute)).toISOString();
const order = (entries: ReturnType<typeof mergeEntries>) =>
  entries.map((entry) => ("item" in entry ? (entry.item.type === "comment" ? `comment ${entry.item.comment.body}` : entry.item.type === "interaction" ? `request ${entry.item.interaction.title}` : "activity") : "other"));

describe("the order of a task's thread", () => {
  it("puts a decided request where the person decided it", () => {
    const asked = interaction({ id: "i1", title: "Connect website", status: "rejected", createdAt: at(13), resolvedAt: at(17) });
    const said = comment({ id: "c1", body: "We use Next.js", createdAt: at(14) });
    expect(order(mergeEntries([{ type: "interaction", interaction: asked }, { type: "comment", comment: said }], [], []))).toEqual(["comment We use Next.js", "request Connect website"]);
  });

  it("puts a request with no decision where the agent asked it", () => {
    const asked = interaction({ id: "i2", title: "Old question", status: "withdrawn", createdAt: at(13), resolvedAt: null });
    const said = comment({ id: "c2", body: "Later comment", createdAt: at(14) });
    expect(order(mergeEntries([{ type: "comment", comment: said }, { type: "interaction", interaction: asked }], [], []))).toEqual(["request Old question", "comment Later comment"]);
  });
});
