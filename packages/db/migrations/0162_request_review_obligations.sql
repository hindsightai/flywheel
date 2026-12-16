CREATE TABLE "flywheel"."request_review_obligations" (
	"company_id" uuid NOT NULL,
	"thread_id" uuid PRIMARY KEY NOT NULL,
	"work_product_id" uuid NOT NULL,
	"task_id" uuid,
	"owner_agent_id" uuid,
	"revision_id" uuid NOT NULL,
	"interaction_id" uuid NOT NULL,
	"effect_kind" text NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "request_review_status" CHECK ("flywheel"."request_review_obligations"."status" in ('ready', 'revising', 'approved', 'withdrawn'))
);
--> statement-breakpoint
ALTER TABLE "flywheel"."request_thread_attempts" ADD COLUMN "review" jsonb;--> statement-breakpoint
ALTER TABLE "flywheel"."request_review_obligations" ADD CONSTRAINT "request_review_obligations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."request_review_obligations" ADD CONSTRAINT "request_review_obligations_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "flywheel"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."request_review_obligations" ADD CONSTRAINT "request_review_obligations_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "flywheel"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."request_review_obligations" ADD CONSTRAINT "request_review_obligations_owner_agent_id_agents_id_fk" FOREIGN KEY ("owner_agent_id") REFERENCES "flywheel"."agents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."request_review_obligations" ADD CONSTRAINT "request_review_thread_fk" FOREIGN KEY ("company_id","thread_id") REFERENCES "flywheel"."request_threads"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "request_review_work_product_idx" ON "flywheel"."request_review_obligations" USING btree ("company_id","work_product_id");--> statement-breakpoint
CREATE INDEX "request_review_task_idx" ON "flywheel"."request_review_obligations" USING btree ("company_id","task_id");--> statement-breakpoint
CREATE INDEX "request_review_interaction_idx" ON "flywheel"."request_review_obligations" USING btree ("company_id","interaction_id");--> statement-breakpoint
CREATE INDEX "request_review_ready_idx" ON "flywheel"."request_review_obligations" USING btree ("company_id","thread_id") WHERE "flywheel"."request_review_obligations"."status" = 'ready';