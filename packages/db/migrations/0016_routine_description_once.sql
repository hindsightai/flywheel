-- Task 8.3: a routine a solution made said its function twice, "From X. It runs for Y.". It now says "Runs for Y.".
UPDATE "hindsight_os"."routines" SET "description" = regexp_replace("description", '^From .+\. It runs for (.+)\.$', 'Runs for \1.') WHERE "description" ~ '^From .+\. It runs for .+\.$';
