-- P10c R50: the product calls the human the Boss. The Chief of Staff has called him that since P10a, while the
-- sidebar and the seeded user row still said Operator.
--
-- Only the row a local install seeds itself, and only while it still carries the name the seed gave it. A person
-- who set their own name keeps it. The slug does not move, so /u/operator keeps working.
UPDATE "hindsight_os"."users" SET "display_name" = 'Boss'
  WHERE "slug" = 'operator' AND "display_name" = 'Operator';
