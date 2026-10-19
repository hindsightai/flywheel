import type { Actor, ActorKind } from "@hindsight-os/shared";

/** The two actor columns → an API actor. The DB check guarantees both or neither. */
export function toActor(kind: ActorKind | null, id: string | null): Actor | null {
  return kind !== null && id !== null ? { kind, id } : null;
}

/** An API actor → the two columns, for inserts and updates. */
export function actorPair(actor: Actor | null): { kind: ActorKind | null; id: string | null } {
  return actor ? { kind: actor.kind, id: actor.id } : { kind: null, id: null };
}

export function sameActor(a: Actor | null, b: Actor | null): boolean {
  if (a === null || b === null) return a === b;
  return a.kind === b.kind && a.id === b.id;
}
