# Declared deliverables

**Goal:** the Artifacts page shows what the company made, and nothing else.

## What is wrong now

Tidewater Foraging produced one deliverable, a 31 MB, 29-page printable field guide at
`_shared/production/tidewater-seaweed-guide-release.pdf`. It is not an artifact. Nothing in the product can
reach it.

The gallery holds 93 artifacts. Every one is `kind: document`, not one has a file, and their titles are
"Upload size caps on the three free preflight services" and "Blocked source link resolution". They are a
working team's notes.

Two causes, both in the code's own words:

- `services/documents.ts` registers every document an agent writes as an artifact. The comment above it says
  why: the gallery was empty, and "bookkeeping an agent has to remember is bookkeeping that does not happen".
  The cure for an empty gallery filled it with everything.
- `auth/agent-surface.ts` carries no artifacts route, and `agents/me/*` has no artifacts verb. An agent cannot
  hand over a file even when it has made one.

## The decision

The Boss chose: **an artifact is something an agent explicitly hands over.** A produced file, or a document it
declares a deliverable. Working notes stay documents on their task and never enter the gallery.

This accepts the risk the old comment named. An agent that forgets to declare leaves the gallery empty. The
answer to that is teaching in the prompt and an empty state that says what to do, not registering everything.

## What changes

### 1. An agent can hand over a file

`POST /api/v1/agents/me/artifacts`, next to the document and finding verbs it already has.

```
{ title, path?, documentId?, body?, taskId? }
```

Exactly one of `path`, `documentId`, `body`, which is the rule the `artifacts` table already enforces with a
check constraint.

`path` is resolved against two roots and nothing else: the run's own working directory, and the company's
`_shared`. `workdir.ts` already computes both as pure functions of `instanceDir`, `companyId` and `taskId`, so
the route resolves the same paths the run was given. A path that escapes either root is refused. The server
reads the bytes, stores an asset, and writes the artifact row.

### 2. A deliverable may be bigger than an attachment, and may be a video

`MAX_ASSET_BYTES` is 25 MB and `ALLOWED_CONTENT_TYPES` has no video. The guide is 31 MB, so the one real
deliverable this company made would be refused by the only route that could take it. Paperclip's deliverables
include videos.

A deliverable gets its own ceiling and its own type list. Ordinary attachments keep theirs. The limits stay
separate because they answer different questions: an attachment is something a person drops on a task, a
deliverable is the thing the company exists to produce.

### 3. Documents stop registering themselves

`registerAsArtifact` goes. A document becomes an artifact when an agent says so, through the route above, and
not before.

### 4. The agent is told

One line in the tool list beside the others, in the voice the rest of them use: when the work produces
something the Boss asked for, hand it over, and what counts as that.

## What this does not do

The 93 artifacts already on Tidewater stay. They are history and deleting them is the Boss's call, not a
migration's. The gallery for that company stays wrong; the next company's is right.

Three of the Boss's other reports wait on this and are not in this change: the top objective's page should
show the finished product (111), a project page should say what it set out to deliver and what arrived (110),
and a key result should explain itself and open (109). Each of them wants a deliverable to be a real object
first.

## Tests

- A path outside both roots is refused, and the traversal case with it.
- A file inside `_shared` becomes an asset and an artifact the gallery returns.
- A document an agent writes does **not** appear in the gallery until it is declared.
- A person's own document still does not appear, which is the existing rule.
- The deliverable ceiling takes a file the attachment ceiling would refuse.
