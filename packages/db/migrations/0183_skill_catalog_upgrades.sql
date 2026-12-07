CREATE TABLE "hindsight_os"."skill_catalog_reviews" (
	"skill_id" uuid PRIMARY KEY NOT NULL,
	"task_id" uuid NOT NULL,
	"incoming" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_versions" ADD COLUMN "catalog_base" jsonb;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_catalog_reviews" ADD CONSTRAINT "skill_catalog_reviews_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "hindsight_os"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."skill_catalog_reviews" ADD CONSTRAINT "skill_catalog_reviews_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "hindsight_os"."tasks"("id") ON DELETE cascade ON UPDATE no action;