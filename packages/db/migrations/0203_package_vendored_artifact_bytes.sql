CREATE TABLE "hindsight_os"."package_vendored_chunks" (
	"digest" text NOT NULL,
	"ordinal" integer NOT NULL,
	"bytes" "bytea" NOT NULL,
	CONSTRAINT "package_vendored_chunks_digest_ordinal_pk" PRIMARY KEY("digest","ordinal")
);
