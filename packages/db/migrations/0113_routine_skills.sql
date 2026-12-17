CREATE TABLE "flywheel"."routine_skills" (
	"routine_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "routine_skills_routine_id_skill_id_pk" PRIMARY KEY("routine_id","skill_id")
);
--> statement-breakpoint
ALTER TABLE "flywheel"."routine_skills" ADD CONSTRAINT "routine_skills_routine_id_routines_id_fk" FOREIGN KEY ("routine_id") REFERENCES "flywheel"."routines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flywheel"."routine_skills" ADD CONSTRAINT "routine_skills_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "flywheel"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "routine_skills_skill_idx" ON "flywheel"."routine_skills" USING btree ("skill_id");