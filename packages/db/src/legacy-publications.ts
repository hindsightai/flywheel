import { text, timestamp, uuid } from "drizzle-orm/pg-core";
import { flywheel } from "./schema";

/** A-schema reader for offline conversion only. The current application schema has no publication table. */
export const youtubePublications = flywheel.table("youtube_publications", {
  workProductId: uuid("work_product_id").primaryKey(),
  companyId: uuid("company_id").notNull(),
  revisionId: uuid("revision_id").notNull(),
  channelId: text("channel_id").notNull(),
  videoId: text("video_id").notNull(),
  visibility: text("visibility").$type<"private" | "unlisted" | "scheduled" | "public">().notNull(),
  releaseAt: timestamp("release_at", { withTimezone: true }),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  evidence: text("evidence").notNull(),
  sourceTaskId: uuid("source_task_id").notNull(),
  sourceRunId: uuid("source_run_id").notNull(),
});
