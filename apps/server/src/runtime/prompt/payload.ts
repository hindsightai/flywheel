import type { PromptInput } from "./types";

/** The payload of the wake row. A writer in another file made it, so each reader checks the shape of what it reads. */
export type Payload = Record<string, unknown>;

/** The payload of the wake of this run. A run with no payload gets an empty one. */
export const payloadOf = (input: PromptInput): Payload => input.wakePayload ?? {};

/** The value as a list. A value that is no list gives an empty list. */
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** The value as text. A value that is no text gives an empty text. */
export const str = (v: unknown): string => (typeof v === "string" ? v : "");
