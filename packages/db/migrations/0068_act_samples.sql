CREATE TABLE "flywheel"."act_samples" (
	"company_id" uuid NOT NULL REFERENCES "flywheel"."companies"("id") ON DELETE cascade,
	"act" "flywheel"."act_kind" NOT NULL,
	"scope" text NOT NULL,
	"seen" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "act_samples_company_id_act_scope_pk" PRIMARY KEY("company_id","act","scope")
);
