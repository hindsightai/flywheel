-- A version can say it changes the text only and keeps the file on purpose.
ALTER TABLE "flywheel"."document_revisions" ADD COLUMN "same_file" boolean DEFAULT false NOT NULL;