CREATE TABLE "flywheel"."north_star_measures" (
	"north_star_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"measure_key" text NOT NULL,
	CONSTRAINT "north_star_measures_north_star_id_position_pk" PRIMARY KEY("north_star_id","position")
);
--> statement-breakpoint
ALTER TABLE "flywheel"."north_stars" ADD COLUMN "body" text;--> statement-breakpoint
ALTER TABLE "flywheel"."north_star_measures" ADD CONSTRAINT "north_star_measures_north_star_id_north_stars_id_fk" FOREIGN KEY ("north_star_id") REFERENCES "flywheel"."north_stars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "north_star_measures_key_uq" ON "flywheel"."north_star_measures" USING btree ("north_star_id","measure_key");--> statement-breakpoint
INSERT INTO "flywheel"."north_star_measures" ("north_star_id", "position", "measure_key") SELECT "id", 0, "measure_key" FROM "flywheel"."north_stars";
