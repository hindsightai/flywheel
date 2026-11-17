import { z } from "zod";
import { Id, Slug } from "../domain/slug";
import { RepositoryDeliver } from "./repositories";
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

/**
 * Part C5: choose_repository. The lead picks the repository of its function among those a GitHub App of the
 * organization reaches. With no deliveryKey, the server takes the one delivery of the function that accepts a
 * repository. With no endpointId, the server takes the first GitHub App that reaches the repository.
 */
export const RepositoryChoose = z
  .object({ businessFunctionId: Id, owner: RepositoryDeliver.shape.owner, name: RepositoryDeliver.shape.name, deliveryKey: Slug.optional(), endpointId: Id.optional(), reason: Reason })
  .strict()
  .meta({ id: "RepositoryChoose" });
export type RepositoryChoose = z.infer<typeof RepositoryChoose>;

/** Part C5: retire_agent. The lead says why the agent's work is no longer needed. */
export const AgentRetireByAgent = z.object({ reason: Reason }).strict().meta({ id: "AgentRetireByAgent" });
export type AgentRetireByAgent = z.infer<typeof AgentRetireByAgent>;
