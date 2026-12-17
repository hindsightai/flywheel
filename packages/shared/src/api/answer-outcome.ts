import { z } from "zod";
import { Id } from "../domain/slug";
import { RunStatus } from "./runtime";
import { TaskIdentifier, TaskStatus } from "./tasks";

/** A request that waits on the person, with the task that holds it. A question is a setup question; a request is anything else. */
export const AnswerOutcomeWait = z
  .object({ taskId: Id, identifier: TaskIdentifier, title: z.string(), kind: z.enum(["question", "request"]) })
  .meta({ id: "AnswerOutcomeWait" });
export type AnswerOutcomeWait = z.infer<typeof AnswerOutcomeWait>;

/**
 * What the person's answer on a task did.
 *
 * `started` is the task the answer started, with its agent, its newest run and the request it holds for the person.
 * `startsWhen` is the request that must be answered before the team starts. `waiting` lists the other requests of the
 * same business function that wait on the person. A task with no answered setup request has a null `interactionId`.
 */
export const AnswerOutcome = z
  .object({
    interactionId: Id.nullable(),
    started: z
      .object({
        taskId: Id,
        identifier: TaskIdentifier,
        title: z.string(),
        status: TaskStatus,
        agent: z.object({ id: Id, name: z.string() }).nullable(),
        run: z.object({ id: Id, status: RunStatus, finishedAt: z.iso.datetime().nullable() }).nullable(),
        waitsOn: z.object({ title: z.string() }).nullable(),
      })
      .nullable(),
    startsWhen: AnswerOutcomeWait.nullable(),
    waiting: z.array(AnswerOutcomeWait),
  })
  .meta({ id: "AnswerOutcome" });
export type AnswerOutcome = z.infer<typeof AnswerOutcome>;
