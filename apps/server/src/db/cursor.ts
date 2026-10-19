import { Id } from "@hindsight-os/shared";
import { ValidationError } from "../errors";

/**
 * Opaque list cursor: base64url of `{ id }`, the last row of the previous page. Ids are UUID v7,
 * minted in creation order, so `id < cursor` with `ORDER BY id DESC` is an exact keyset.
 * `created_at` is deliberately not part of it: postgres.js Dates drop microseconds, so a
 * timestamp cursor would skip or repeat rows at a page boundary.
 */
export function encodeCursor(id: string): string {
  return Buffer.from(JSON.stringify({ id }), "utf8").toString("base64url");
}

export function decodeCursor(cursor: string): string {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (parsed && typeof parsed === "object" && "id" in parsed) {
      const id = Id.safeParse((parsed as { id: unknown }).id);
      if (id.success) return id.data;
    }
  } catch {
    // A cursor that does not decode is a client error, reported below.
  }
  throw new ValidationError("Request validation failed", { fields: [{ path: "cursor", message: "Malformed cursor" }] });
}
