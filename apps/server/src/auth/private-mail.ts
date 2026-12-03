import { mailRecipient } from "../repos/mail-recipient";
import { and, eq, isNotNull } from "drizzle-orm";
import { tasks, taskInteractions, type Database } from "@hindsight-os/db";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../env";
import { NotFoundError } from "../errors";
import type { CurrentActorResolver } from "./current-actor";

/** Task and interaction aliases must preserve the recipient boundary of a mailbox conversation. */
export function privateMailGuard(db: Database, currentActor: CurrentActorResolver): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const match =
      /^\/api\/v1\/companies\/([\da-f-]+)\/(tasks|interactions)\/(by-identifier\/[^/]+|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})(?:\/|$)/i.exec(
        c.req.path,
      );
    if (!match) return next();
    const [, companyId, kind, ref] = match;
    const actor = await currentActor(c);

    const owned = { userId: mailRecipient, agentId: tasks.conversationAgentId };
    const company = and(eq(tasks.companyId, companyId!), isNotNull(tasks.conversationAgentId));
    const [row] =
      kind === "interactions"
        ? await db
            .select(owned)
            .from(taskInteractions)
            .innerJoin(tasks, eq(taskInteractions.taskId, tasks.id))
            .where(and(company, eq(taskInteractions.id, ref!)))
        : await db
            .select(owned)
            .from(tasks)
            .where(
              and(
                company,
                ref!.startsWith("by-identifier/")
                  ? eq(tasks.identifier, decodeURIComponent(ref!.slice("by-identifier/".length)))
                  : eq(tasks.id, ref!),
              ),
            );
    if (row && (actor.kind === "user" ? row.userId : row.agentId) !== actor.id) throw new NotFoundError("Task not found");
    return next();
  };
}
