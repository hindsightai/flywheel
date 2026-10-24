import { z } from "zod";
import { Id } from "../domain/slug";
import { Agent } from "./agents";
import { Approval } from "./approvals";
import { GoalDetail } from "./goals";

/**
 * P10a: where the Chief of Staff's orientation stands. The stage lives on the server (`chief_orientations.stage`) and
 * moves only through the orientation service, so the home page and the Chief's prompt read the same progression.
 */
export const OrientationStage = z.enum(["objective", "details", "okr", "team_pending", "team", "running", "complete"]);
export type OrientationStage = z.infer<typeof OrientationStage>;

/** The home page's one read: the Chief, the stage, the two boards, and the run whose words are streaming. */
export const ChiefState = z
  .object({
    chief: Agent,
    conversationTaskId: Id,
    stage: OrientationStage,
    /** The OKR board: the draft goal with its key results, or null before the Chief has drafted one. */
    draftGoal: GoalDetail.nullable(),
    /** The open `org_proposal` approval; its subject is rendered by the web. Null until the Chief proposes, and after a decision. */
    proposal: Approval.nullable(),
    /** The Chief's running (or queued) run on the conversation task, for the typing stream; null when she is not mid-reply. */
    liveRunId: Id.nullable(),
  })
  .meta({ id: "ChiefState" });
export type ChiefState = z.infer<typeof ChiefState>;
