import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * `system` is the product itself. It signs text that no agent and no person wrote, such as the tasks a catalog
 * entry raises when the person picks it. It is never an assignee: the server finds no member with its id.
 */
export const ActorKind = z.enum(["agent", "user", "system"]);
export type ActorKind = z.infer<typeof ActorKind>;

/**
 * Spec §5 actor pattern: an agent or a person, stored as `<name>_kind` + `<name>_id`.
 * There is no foreign key; the server validates existence on every write.
 */
export const Actor = z.object({ kind: ActorKind, id: Id }).meta({ id: "Actor" });
export type Actor = z.infer<typeof Actor>;

/** The one system actor. Its id is the nil UUID, because the actor pattern stores a kind and an id together. */
export const SYSTEM_ACTOR_ID = "00000000-0000-0000-0000-000000000000";
export const SYSTEM_ACTOR: Actor = { kind: "system", id: SYSTEM_ACTOR_ID };
