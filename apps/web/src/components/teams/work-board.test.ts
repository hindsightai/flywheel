import { pipeline, pipelineId, stageIds } from "@/components/pipelines/test-fixtures";
import { businessFunction, deliverableType, typeIds, workProductType } from "@/components/teams/test-fixtures";
import { inStage, workProductDetail, workProductItem, workTask } from "@/components/work-products/test-fixtures";
import { fieldLabel, fieldRows, newestFacts, passesWork, stageSteps, tasksByStage, workLanes, workTabs } from "./work-board";

const stages = pipeline().stages;
const second = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a02";
const third = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a03";

describe("the Work page's tabs", () => {
  it("gives a tab to each type with stages, with its stages in order", () => {
    const fn = businessFunction({ deliverableTypes: [deliverableType({ pipelineId }), workProductType()] });
    const reversed = pipeline({ stages: [...stages].reverse() });
    const tabs = workTabs([fn], [reversed], []);
    expect(tabs.map((tab) => tab.type.id)).toEqual([typeIds.shortVideo]);
    expect(tabs[0]!.stages.map((stage) => stage.key)).toEqual(["triage", "working", "done"]);
  });

  it("gives a tab to a type with no stages when it has a work product", () => {
    const fn = businessFunction({ deliverableTypes: [workProductType()] });
    const tabs = workTabs([fn], [], [workProductItem({ type: { id: typeIds.factSheet, key: "fact-sheet", label: "Fact sheet", isDeliverable: false }, stage: null })]);
    expect(tabs.map((tab) => tab.type.id)).toEqual([typeIds.factSheet]);
    expect(tabs[0]!.stages).toEqual([]);
  });
});

describe("the Work page's lanes", () => {
  it("is one lane per stage, in order, empty lanes included", () => {
    const lanes = workLanes(stages, [workProductItem()]);
    expect(lanes.map((lane) => lane.key)).toEqual([stageIds.triage, stageIds.working, stageIds.done]);
    expect(lanes.map((lane) => lane.cards.length)).toEqual([0, 1, 0]);
    expect(lanes[2]!.terminal).toBe(true);
  });

  it("puts what waits on you first, then what is blocked, inside a lane", () => {
    const plain = workProductItem({ id: workProductItem().id, updatedAt: "2026-10-30T09:00:00.000Z" });
    const blocked = workProductItem({ id: second, flags: { waitingOnYou: false, blocked: true } });
    const waiting = workProductItem({ id: third, flags: { waitingOnYou: true, blocked: false } });
    const [, working] = workLanes(stages, [plain, blocked, waiting]);
    expect(working!.cards.map((card) => card.id)).toEqual([third, second, plain.id]);
  });

  it("adds a last lane for a work product with no stage", () => {
    const lanes = workLanes(stages, [workProductItem({ stage: null })]);
    expect(lanes.at(-1)!.key).toBe("none");
    expect(lanes.at(-1)!.cards).toHaveLength(1);
  });

  it("keeps the cards each chip names", () => {
    const working = workProductItem({ workingNow: { agent: { id: second, name: "Maya Chen" }, task: { id: third, identifier: "MEDA-402", title: "Write the script" }, since: "2026-10-28T10:00:00.000Z" } });
    expect(passesWork(working, "working")).toBe(true);
    expect(passesWork(workProductItem(), "working")).toBe(false);
    expect(passesWork(workProductItem({ flags: { waitingOnYou: true, blocked: false } }), "waiting")).toBe(true);
    expect(passesWork(workProductItem({ flags: { waitingOnYou: false, blocked: true } }), "blocked")).toBe(true);
    expect(passesWork(workProductItem(), "all")).toBe(true);
  });
});

describe("fields", () => {
  it("reads a field name as words", () => {
    expect(fieldLabel("searches_a_month")).toBe("Searches a month");
    expect(fieldLabel("car-model")).toBe("Car model");
  });

  it("lists the declared fields first, in their order, and drops the empty ones", () => {
    const rows = fieldRows({ extra: "x", views: 1200, car: "Ford", empty: "" }, [{ name: "car", kind: "text", required: false, identity: false, choice: false }, { name: "views", kind: "number", required: false, identity: false, choice: false }], "Yes", "No");
    expect(rows.map((row) => [row.name, row.text])).toEqual([
      ["car", "Ford"],
      ["views", "1,200"],
      ["extra", "x"],
    ]);
  });
});

describe("the work product page", () => {
  it("keeps the newest reading of each measure", () => {
    const fact = { id: second, measureId: "m1", measureKey: "views", measureName: "Views", value: 10, readAt: "2026-10-28T09:00:00.000Z", taskId: null };
    const newer = { ...fact, id: third, value: 20, readAt: "2026-10-29T09:00:00.000Z" };
    expect(newestFacts([fact, newer]).map((row) => row.value)).toEqual([20]);
  });

  it("marks the stages before the current one done, with when each was entered", () => {
    const detail = workProductDetail();
    const steps = stageSteps(detail.stages, inStage("working").id, detail.activity);
    expect(steps.map((step) => step.step)).toEqual(["done", "current", "later"]);
    expect(steps[0]!.enteredAt).toBe("2026-10-28T09:00:00.000Z");
    expect(steps[1]!.enteredAt).toBe("2026-10-28T10:00:00.000Z");
    expect(steps[2]!.enteredAt).toBeNull();
  });

  it("groups the tasks under the stage each one served, in stage order", () => {
    const loose = workTask({ id: third, identifier: "MEDA-409", stageId: null });
    const late = workTask({ id: second, identifier: "MEDA-405", stageId: stageIds.working });
    const groups = tasksByStage(stages, [late, loose, workTask()]);
    expect(groups.map((group) => [group.stage?.id ?? null, group.tasks.map((task) => task.identifier)])).toEqual([
      [stageIds.triage, ["MEDA-401"]],
      [stageIds.working, ["MEDA-405"]],
      [null, ["MEDA-409"]],
    ]);
  });
});
