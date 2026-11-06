CREATE TABLE "hindsight_os"."function_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"business_function_id" uuid NOT NULL,
	"delivery_key" text NOT NULL,
	"kind" text NOT NULL,
	"repository_id" uuid
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."pull_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"repository_id" uuid NOT NULL,
	"work_product_id" uuid NOT NULL,
	"number" integer,
	"url" text,
	"state" text NOT NULL,
	"last_pushed_sha" text,
	"head_sha" text,
	"preview_state" text DEFAULT 'building' NOT NULL,
	"preview_url" text,
	"preview_path" text,
	"last_comment_id" text,
	"failed_check_wakes" integer DEFAULT 0 NOT NULL,
	"last_polled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pull_requests_state" CHECK ("hindsight_os"."pull_requests"."state" in ('pushing', 'draft', 'ready', 'merged', 'closed')),
	CONSTRAINT "pull_requests_preview_state" CHECK ("hindsight_os"."pull_requests"."preview_state" in ('building', 'ready', 'none'))
);
--> statement-breakpoint
CREATE TABLE "hindsight_os"."repositories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"owner" text NOT NULL,
	"name" text NOT NULL,
	"default_branch" text NOT NULL,
	"installation_id" text NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repositories_provider" CHECK ("hindsight_os"."repositories"."provider" in ('github'))
);
--> statement-breakpoint
ALTER TABLE "hindsight_os"."pipeline_stages" ADD COLUMN "advanced_by_server" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD COLUMN "repository_id" uuid;--> statement-breakpoint
ALTER TABLE "hindsight_os"."function_deliveries" ADD CONSTRAINT "function_deliveries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."function_deliveries" ADD CONSTRAINT "function_deliveries_business_function_id_business_functions_id_fk" FOREIGN KEY ("business_function_id") REFERENCES "hindsight_os"."business_functions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."function_deliveries" ADD CONSTRAINT "function_deliveries_repository_id_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "hindsight_os"."repositories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pull_requests" ADD CONSTRAINT "pull_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pull_requests" ADD CONSTRAINT "pull_requests_repository_id_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "hindsight_os"."repositories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."pull_requests" ADD CONSTRAINT "pull_requests_work_product_id_work_products_id_fk" FOREIGN KEY ("work_product_id") REFERENCES "hindsight_os"."work_products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."repositories" ADD CONSTRAINT "repositories_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "hindsight_os"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hindsight_os"."repositories" ADD CONSTRAINT "repositories_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "hindsight_os"."chat_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "function_deliveries_function_key_uq" ON "hindsight_os"."function_deliveries" USING btree ("business_function_id","delivery_key");--> statement-breakpoint
CREATE UNIQUE INDEX "pull_requests_work_product_uq" ON "hindsight_os"."pull_requests" USING btree ("work_product_id");--> statement-breakpoint
CREATE INDEX "pull_requests_repository_idx" ON "hindsight_os"."pull_requests" USING btree ("repository_id");--> statement-breakpoint
CREATE UNIQUE INDEX "repositories_provider_owner_name_uq" ON "hindsight_os"."repositories" USING btree ("company_id","provider",lower("owner"),lower("name"));--> statement-breakpoint
ALTER TABLE "hindsight_os"."tasks" ADD CONSTRAINT "tasks_repository_id_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "hindsight_os"."repositories"("id") ON DELETE set null ON UPDATE no action;