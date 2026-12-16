-- Runs once, on first start of an empty volume.
CREATE DATABASE hindsight;
CREATE DATABASE flywheel;

\connect hindsight
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

\connect flywheel
-- Reserved for hashing helpers; not required for UUID generation (ids are minted in application code).
CREATE EXTENSION IF NOT EXISTS pgcrypto;
