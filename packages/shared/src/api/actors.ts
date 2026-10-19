import { z } from "zod";
import { Id } from "../domain/slug";

export const ActorKind = z.enum(["agent", "user"]);
export type ActorKind = z.infer<typeof ActorKind>;

/**
 * Spec §5 actor pattern: an agent or a person, stored as `<name>_kind` + `<name>_id`.
 * There is no foreign key; the server validates existence on every write.
 */
export const Actor = z.object({ kind: ActorKind, id: Id }).meta({ id: "Actor" });
export type Actor = z.infer<typeof Actor>;
