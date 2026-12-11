import { PUBLISH_LONG_FORM_CONTENT } from "@hindsight-os/shared";
import { stageVisits } from "../../src/services/stage-visits";

const at = new Date("2026-12-10T21:00:00Z");
const event = (kind: string, fromStageId: string | null, toStageId: string | null) => ({ kind, fromStageId, toStageId, createdAt: at });
const visit = (stageId: string, enteredAt: string | null = at.toISOString()) => ({ stageId, enteredAt });

it("keeps the article's route through the installed long-form fork", () => {
  const outline = PUBLISH_LONG_FORM_CONTENT.steps.find(stage => stage.key === "outline")!;
  expect(outline.next).toEqual(["draft", "video-cut"]);
  const events = [event("created", null, "topic-picked"), event("moved", "topic-picked", "outline"), event("moved", "outline", "draft"), event("moved", "draft", "review")];
  expect(stageVisits(events, "review", at)).toEqual(["topic-picked", "outline", "draft", "review"].map(stage => visit(stage)));
});

it("includes a custom team's repeated visit, a legacy exit, and the known current stage", () => {
  const events = [event("moved", "intake", "repair"), event("moved", "repair", "inspection"), event("sent_back", "inspection", "repair"), event("sent_back", "repair", "repair"), event("fields_changed", null, "spare")];
  expect(stageVisits(events, "collection", null)).toEqual([visit("intake", null), visit("repair"), visit("inspection"), visit("repair"), visit("collection", null)]);
});
