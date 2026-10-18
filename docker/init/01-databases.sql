-- Runs once, on first start of an empty volume.
CREATE DATABASE hindsight;
CREATE DATABASE hindsight_os;

\connect hindsight
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

\connect hindsight_os
CREATE EXTENSION IF NOT EXISTS pgcrypto;
