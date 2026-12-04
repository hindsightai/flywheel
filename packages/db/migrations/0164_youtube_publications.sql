CREATE TABLE "hindsight_os"."youtube_publications" (
	"work_product_id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"revision_id" uuid NOT NULL,
	"channel_id" text NOT NULL,
	"video_id" text NOT NULL,
	"visibility" text NOT NULL,
	"release_at" timestamp with time zone,
	"observed_at" timestamp with time zone NOT NULL,
	"evidence" text NOT NULL,
	"source_task_id" uuid NOT NULL,
	"source_run_id" uuid NOT NULL,
	CONSTRAINT "youtube_publications_visibility" CHECK ("hindsight_os"."youtube_publications"."visibility" in ('private', 'unlisted', 'scheduled', 'public'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."youtube_publications" ADD CONSTRAINT "youtube_publications_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."youtube_publications" ADD CONSTRAINT "youtube_publications_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."youtube_publications" ADD CONSTRAINT "youtube_publications_revision_id_document_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "hindsight_os"."document_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "youtube_publications_video_idx" ON "hindsight_os"."youtube_publications" USING btree ("company_id","video_id");