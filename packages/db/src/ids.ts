import { v7 as uuidv7 } from "uuid";

/** RFC 9562 UUID v7, minted by the application (spec §5): time-ordered, so primary keys cluster by insertion time. */
export function newId(): string {
  return uuidv7();
}
