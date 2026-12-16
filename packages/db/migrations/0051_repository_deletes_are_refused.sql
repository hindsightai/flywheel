ALTER TABLE "flywheel"."pull_requests" DROP CONSTRAINT "pull_requests_repository_id_repositories_id_fk";
--> statement-breakpoint
ALTER TABLE "flywheel"."repositories" DROP CONSTRAINT "repositories_endpoint_id_chat_endpoints_id_fk";
--> statement-breakpoint
ALTER TABLE "flywheel"."pull_requests" ADD CONSTRAINT "pull_requests_repository_id_repositories_id_fk" FOREIGN KEY ("repository_id") REFERENCES "flywheel"."repositories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."repositories" ADD CONSTRAINT "repositories_endpoint_id_chat_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "flywheel"."chat_endpoints"("id") ON DELETE no action ON UPDATE no action;