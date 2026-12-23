CREATE TABLE "flywheel"."work_product_internal_releases" (
	"company_id" uuid NOT NULL,
	"work_product_id" uuid NOT NULL,
	"item_key" text NOT NULL,
	"revision_id" uuid PRIMARY KEY NOT NULL,
	"source_revision_id" uuid NOT NULL,
	"manifest_revision_id" uuid NOT NULL,
	"review_revision_id" uuid NOT NULL,
	"approval_id" uuid NOT NULL,
	"released_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_internal_releases" ADD CONSTRAINT "work_product_internal_releases_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "flywheel"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_internal_releases" ADD CONSTRAINT "work_product_internal_releases_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "flywheel"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_internal_releases" ADD CONSTRAINT "work_product_internal_releases_revision_id_document_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "flywheel"."document_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_internal_releases" ADD CONSTRAINT "work_product_internal_releases_source_revision_id_document_revisions_id_fk" FOREIGN KEY ("source_revision_id") REFERENCES "flywheel"."document_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_internal_releases" ADD CONSTRAINT "work_product_internal_releases_manifest_revision_id_document_revisions_id_fk" FOREIGN KEY ("manifest_revision_id") REFERENCES "flywheel"."document_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_internal_releases" ADD CONSTRAINT "work_product_internal_releases_review_revision_id_document_revisions_id_fk" FOREIGN KEY ("review_revision_id") REFERENCES "flywheel"."document_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."work_product_internal_releases" ADD CONSTRAINT "work_product_internal_releases_approval_id_task_interactions_id_fk" FOREIGN KEY ("approval_id") REFERENCES "flywheel"."task_interactions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "internal_release_approval_item" ON "flywheel"."work_product_internal_releases" USING btree ("approval_id","item_key");--> statement-breakpoint
CREATE INDEX "internal_release_item" ON "flywheel"."work_product_internal_releases" USING btree ("company_id","item_key");