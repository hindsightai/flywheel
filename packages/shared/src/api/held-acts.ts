import { z } from "zod";
import { Id } from "../domain/slug";
import { TaskInteraction } from "./interactions";

/** Why the agent acts. The person reads it on the request when a rule holds the act. */
const Reason = z.string().trim().min(1).max(2000);

/**
 * Part C5: what an act an agent asks for answers. `held` is true when a rule holds the act. Then `request` is the
 * approval the person decides. Else the server did the act at once. `message` says what the agent does next.
 */
export const HeldActResult = z.object({ held: z.boolean(), request: TaskInteraction.nullable(), message: z.string() }).meta({ id: "HeldActResult" });
export type HeldActResult = z.infer<typeof HeldActResult>;

/** Part C5: cancel_task. The agent says why the task is no longer needed. */
export const TaskCancelByAgent = z.object({ reason: Reason }).strict().meta({ id: "TaskCancelByAgent" });
export type TaskCancelByAgent = z.infer<typeof TaskCancelByAgent>;

/** Part C5: change_testing. The lead turns testing of its function on or off. */
export const TestingChange = z.object({ businessFunctionId: Id, tests: z.boolean(), reason: Reason }).strict().meta({ id: "TestingChange" });
export type TestingChange = z.infer<typeof TestingChange>;
