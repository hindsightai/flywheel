import { pipeline, pipelineId, stageIds } from "@/components/pipelines/test-fixtures";
import { businessFunction, deliverableType, typeIds, workProductType } from "@/components/teams/test-fixtures";
import { inStage, workProductDetail, workProductItem, workTask } from "@/components/work-products/test-fixtures";
import { cardLine, fieldLabel, fieldRows, newestFacts, nextStep, passesWork, shownFacts, stripBoxes, tasksByStage, whatDoneDoes, workLanes, workTabs } from "../../../src/components/teams/work-board";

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
    const tabs = workTabs([fn], [], [workProductItem({ type: { id: typeIds.factSheet, key: "fact-sheet", label: "Fact sheet", isDeliverable: false, deliverableMedia: null }, stage: null })]);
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
    const blocked = workProductItem({ id: second, flags: { waitingOnYou: false, blocked: true, blockedReason: null } });
    const waiting = workProductItem({ id: third, flags: { waitingOnYou: true, blocked: false, blockedReason: null } });
    const [, working] = workLanes(stages, [plain, blocked, waiting]);
    expect(working!.cards.map((card) => card.id)).toEqual([third, second, plain.id]);
  });

  it("adds a last lane for a work product with no stage", () => {
    const lanes = workLanes(stages, [workProductItem({ stage: null })]);
    expect(lanes.at(-1)!.key).toBe("none");
    expect(lanes.at(-1)!.cards).toHaveLength(1);
  });

  it("keeps open work whose stage was removed, including a type with no stages", () => {
    const item = workProductItem({ stage: inStage("working") });
    for (const remaining of [stages.filter((s) => s.id !== stageIds.working), []]) {
      expect(workLanes(remaining, [item]).at(-1)).toMatchObject({ key: "none", cards: [item] });
    }
  });

  it("keeps the cards each chip names", () => {
    const working = workProductItem({ workingNow: { agent: { id: second, name: "Maya Chen" }, task: { id: third, identifier: "MEDA-402", title: "Write the script" }, since: "2026-10-28T10:00:00.000Z" } });
    expect(passesWork(working, "working")).toBe(true);
    expect(passesWork(workProductItem(), "working")).toBe(false);
    expect(passesWork(workProductItem({ flags: { waitingOnYou: true, blocked: false, blockedReason: null } }), "waiting")).toBe(true);
    expect(passesWork(workProductItem({ flags: { waitingOnYou: false, blocked: true, blockedReason: null } }), "blocked")).toBe(true);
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

  it("puts the first field that does not repeat the title on the card, and a bare link only when nothing else differs", () => {
    expect(cardLine([{ text: " agent memory " }, { text: "https://example.com/a" }, { text: "Recall" }], "Agent Memory")).toBe("Recall");
    expect(cardLine([{ text: "Agent memory" }, { text: "https://example.com/a" }], "Agent memory")).toBe("https://example.com/a");
    expect(cardLine([{ text: "Agent memory" }], "Agent memory")).toBeNull();
    expect(cardLine([{text:"Ford Model T"}], "Ford Model T in 60 seconds")).toBeNull();
    expect(cardLine([], "Agent memory")).toBeNull();
    expect(cardLine([{text: "Orion"}, {text: "June"}], "Launch: Orion")).toBe("June");
    expect(cardLine([{text: "Orion"}], "Orion launch")).toBeNull();
    expect(cardLine([{text: "June"}], "Juneau launch")).toBe("June");
    expect(cardLine([{text: "Orion"}], "First launch: Orion")).toBeNull();
    expect(cardLine([{text:"Orion"}], "Review the Orion project")).toBeNull();
    expect(cardLine([{text:"Net"}], "Network coverage")).toBe("Net");
    expect(cardLine([{text:"200"}], "200 remaining")).toBe("200");
  });
});

describe("the work product page", () => {
  it("keeps the newest reading of each measure", () => {
    const fact = { id: second, measureId: "m1", measureKey: "views", measureName: "Views", unit: "count" as const, value: 10, readAt: "2026-10-28T09:00:00.000Z", taskId: null, hoursAfterSentOut: null, early: false };
    const newer = { ...fact, id: third, value: 20, readAt: "2026-10-29T09:00:00.000Z" };
    expect(newestFacts([fact, newer]).map((row) => row.value)).toEqual([20]);
  });

  it("shows the newest reading of each measure, then the early readings of that measure", () => {
    const reading = (id: string, measureId: string, value: number, readAt: string, early: boolean) => ({ id, measureId, measureKey: measureId, measureName: measureId, unit: "count" as const, value, readAt, taskId: null, hoursAfterSentOut: null, early });
    const facts = [reading("a", "views", 300, "2026-10-02T09:00:00.000Z", true), reading("b", "views", 900, "2026-10-04T09:00:00.000Z", true), reading("c", "views", 1400, "2026-10-08T09:00:00.000Z", false), reading("d", "views", 1500, "2026-10-09T09:00:00.000Z", false), reading("e", "likes", 12, "2026-10-02T09:00:00.000Z", true)];
    expect(shownFacts(facts).map((row) => row.id)).toEqual(["d", "b", "a", "e"]);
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

/** Spec 2026-11-03, rules 4 and 6: where the work product goes when the tasks of its stage are done. */
describe("the next step of a stage", () => {
  const edges = pipeline().transitions;
  const stageAt = (key: "triage" | "working" | "done") => stages.find((stage) => stage.key === key)!;

  it("moves to the one stage a forward edge names", () => {
    expect(nextStep(stages, edges, stageIds.triage, true)).toEqual({ kind: "moves", stage: stageAt("working") });
  });

  it("sends a PRODUCES type out, and closes a TRACKS type, when the next stage is the last one", () => {
    expect(nextStep(stages, edges, stageIds.working, true)).toEqual({ kind: "sendsOut", stage: stageAt("done") });
    expect(nextStep(stages, edges, stageIds.working, false)).toEqual({ kind: "closes", stage: stageAt("done") });
  });

  it("leaves the choice to the stage owner with two forward edges, and reads a backward edge as no choice", () => {
    expect(nextStep(stages, [...edges, { fromStageId: stageIds.triage, toStageId: stageIds.done }], stageIds.triage, true)).toEqual({ kind: "ownerChooses" });
    expect(nextStep(stages, [...edges, { fromStageId: stageIds.working, toStageId: stageIds.triage }], stageIds.working, true).kind).toBe("sendsOut");
  });

  it("says nothing for the last stage, or for a work product in no stage", () => {
    expect(nextStep(stages, edges, stageIds.done, true)).toEqual({ kind: "nothing" });
    expect(nextStep(stages, edges, null, true)).toEqual({ kind: "nothing" });
  });
});

/** The "Part of" card says what this task's done does to its work product. */
describe("what a task's done does", () => {
  const open = workTask({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b02", status: "in_progress", stageId: stageIds.working, completedAt: null });

  it("moves the work product on when it is the last open task", () => {
    const detail = workProductDetail({ tasks: { done: 1, total: 2, open: 1, items: [workTask(), open] } });
    expect(whatDoneDoes(detail, open.id)).toMatchObject({ kind: "sendsOut", stage: { key: "done" } });
  });

  it("waits for the other open tasks of the work product", () => {
    const other = workTask({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b03", status: "todo", completedAt: null });
    const detail = workProductDetail({ tasks: { done: 1, total: 3, open: 2, items: [workTask(), open, other] } });
    expect(whatDoneDoes(detail, open.id)).toEqual({ kind: "waitsForOthers", count: 1 });
  });

  /** Part E: an agent wrote the task of the next stage. It waits in backlog for that stage, so done does not wait for it. */
  it("does not wait for a written task of the next stage", () => {
    const written = workTask({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b04", status: "backlog", stageId: stageIds.done, completedAt: null });
    const detail = workProductDetail({ tasks: { done: 1, total: 3, open: 2, items: [workTask(), open, written] } });
    expect(whatDoneDoes(detail, open.id)).toMatchObject({ kind: "sendsOut", stage: { key: "done" } });
    // A backlog task of the current stage still holds the done.
    const sameStage = workTask({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8b05", status: "backlog", stageId: stageIds.working, completedAt: null });
    expect(whatDoneDoes(workProductDetail({ tasks: { done: 1, total: 3, open: 2, items: [workTask(), open, sameStage] } }), open.id)).toEqual({ kind: "waitsForOthers", count: 1 });
  });

  it("does nothing more for a task that is done, or for a work product that is out", () => {
    expect(whatDoneDoes(workProductDetail(), workTask().id)).toEqual({ kind: "nothing" });
    expect(whatDoneDoes(workProductDetail({ sentOutAt: "2026-10-29T09:00:00.000Z" }), open.id)).toEqual({ kind: "nothing" });
  });
});

/** Spec 2026-11-03, section 4: the dashboard strip of one type. */
describe("the dashboard strip", () => {
  const now = Date.parse("2026-10-30T09:00:00.000Z");

  it("counts the open work products of each stage, with what needs attention, and the week's on the last stage", () => {
    const boxes = stripBoxes(stages, [
      workProductItem({ stage: inStage("triage"), flags: { waitingOnYou: true, blocked: false, blockedReason: null } }),
      workProductItem({ id: second, stage: inStage("working"), flags: { waitingOnYou: false, blocked: true, blockedReason: null } }),
      workProductItem({ id: third, stage: inStage("working"), workingNow: { agent: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8e01", name: "Writer" }, task: { id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8e02", identifier: "MEDA-1", title: "Draft" }, since: "2026-10-30T08:00:00.000Z" } }),
      workProductItem({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a04", stage: inStage("done"), sentOutAt: "2026-10-29T09:00:00.000Z" }),
      workProductItem({ id: "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e8a05", stage: inStage("done"), sentOutAt: "2026-10-01T09:00:00.000Z" }),
    ], now);
    expect(boxes.map((box) => [box.stage.key, box.count, box.waiting, box.blocked, box.working, box.terminal])).toEqual([
      ["triage", 1, true, 0, 0, false],
      ["working", 2, false, 1, 1, false],
      ["done", 1, false, 0, 0, true],
    ]);
  });
});
