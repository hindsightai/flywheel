# Artifact inspection and file validity

Item 6 · proposed design · baseline `d813c31fc` · 27 December 2026

## Decision

Inspect the staged bytes once before admitting a new deliverable. Reject malformed or misidentified files. Store objective observations with the asset. Give the existing reviewer those observations alongside the exact file it already reads. Keep one review decision and one completion path.

**An intact silent video passes file inspection.** If the request calls for narration, the reviewer should request a correction. This design makes missing sound visible but cannot guarantee that a reviewer will follow the evidence. If the product needs a hard guarantee of narration, this proposal alone does not provide it.

## Evidence and scope

A disposable integration probe adapted from [the stored-file test](../apps/server/test/services/assignment-delivery.test.ts#L535) instantiated an empty team in PostgreSQL, called the real assignment API with separate author and reviewer runs, read back the stored bytes after replacing the workspace copy, scripted acceptance, completed the task and checked library membership. A second pass set the assignment type to video. These probes measure enforcement, not agent reliability.

| Input | Generic type today | Video type today | Proposed admission | What the reviewer sees |
|---|---|---|---|---|
| Playable MP4 with tone | Delivered | Delivered | Admit | Audio signal detected. Speech unverified |
| MP4 without audio | Delivered | Delivered | Admit | No audio stream |
| MP4 with digital silence | Delivered | Delivered | Admit | Audio stream present, all decoded samples zero |
| Plain text named movie.mp4 | Delivered | Delivered | Reject | Author receives format error before review |
| Plain text named report.pdf | Delivered | Type mismatch | Reject | Author receives format error before review |
| Readable one-page PDF requested as two pages | Untested | Type mismatch | Admit for a PDF | Actual page count 1 |

No new business-function rules. No changes to plain task attachments, private uploads, inline documents, external publication authority, lookbacks or approval counts. An agent may still attach a broken example to a task for troubleshooting. Attaching it confers no right to use it as a newly authored delivery revision.

## Same path before and after

Server references are under [apps/server/src](../apps/server/src). Each row is the same decision in both versions.

| Decision and code | Before | After |
|---|---|---|
| Workspace entry, [agent-api.ts:469–500](../apps/server/src/services/agent-api.ts#L469) | Derives a MIME label from the extension and compares it to the requested family | Derive a candidate label only. Pass the type ID and candidate to staging. Remove the local family decision |
| Multipart entry, [routes/attachments.ts:101–118](../apps/server/src/routes/attachments.ts#L101) | Passes the client MIME, size, disposition and optional type ID | Same transport. Reject conflicting recognized filename and MIME in staging. No route validator |
| Admit file, [attachments.ts:229–292](../apps/server/src/services/attachments.ts#L229) | Checks allowlist, type limit, length and stat, then inserts asset | Owns the same limits and invokes inspection after storage and before returning the staged handle. Commits facts with asset |
| Select revision, [agent-api.ts:443–464](../apps/server/src/services/agent-api.ts#L443) | File artifact links asset to revision | Same link. Only staged deliverable files can enter this write path |
| Reconstruct inventory, [assignment-delivery.ts:143–192](../apps/server/src/services/assignment-delivery.ts#L143) | Compares MIME prefix with required family | Use the same family predicate as admission, with inspected type for new assets. Keep inventory small |
| Keyed read, [assignment-delivery.ts:471–483](../apps/server/src/services/assignment-delivery.ts#L471) | Copies revision bytes and returns source evidence when present | Include stored observations in both response branches. Do not add them to the review snapshot |
| Decide fitness, [assignment-lifecycle.ts:235–260](../apps/server/src/services/assignment-lifecycle.ts#L235) | Fresh reviewer checks requirements, current reads and refreshed sources | Same authority. Reviewer receives facts to compare against the request. No new acceptance flag |
| Finish, [assignment-delivery.ts:101–133](../apps/server/src/services/assignment-delivery.ts#L101) | Hashes stored file against the accepted inventory | Unchanged. The existing hash protects the inspected bytes. No decoding while holding delivery locks |

### Before

```mermaid
flowchart LR
  A[Workspace] --> B[Stage file]
  U[Multipart] --> B
  B --> C[Check labels and size]
  C --> D[Asset and revision]
  D --> E[Read file]
  E --> F{Reviewer}
  F -->|changes| A
  F -->|accept| G[Verify hash and release]
```

### After

```mermaid
flowchart LR
  A[Workspace] --> B[Stage file]
  U[Multipart] --> B
  B --> C[Check labels, size and bytes]
  C -->|invalid| X[Discard and explain]
  C -->|valid| D[Asset with facts and revision]
  D --> E[Read file with facts]
  E --> F{Reviewer}
  F -->|changes| A
  F -->|accept| G[Verify hash and release]
```

## One owner for each decision

### 1. Admission belongs to attachments.stageUpload

Replace `ceilingFor` with a local `uploadPolicy` returning the existing byte ceiling and required media family from the same tenant-scoped deliverable type lookup. Preserve the current rule that either a deliverable disposition or a type ID selects the deliverable path. Ordinary attachments keep their current allowlist and size limit. Keep the opaque HTML download exception and SVG attachment safeguards.

Move the family test out of [agent-api.ts:492–494](../apps/server/src/services/agent-api.ts#L492) and [assignment-delivery.ts:184](../apps/server/src/services/assignment-delivery.ts#L184) into one pure `matchesRequiredMedia(required, contentType)` in the inspection module. When the media requirement is null, inline content is allowed. A required file needs an asset. A specific family additionally needs a matching MIME prefix. Inventory still checks the current requirement because an older file can be referenced under a different type. Only the inspector decides whether the MIME describes the bytes.

Workspace save paths at [agent-api.ts:575](../apps/server/src/services/agent-api.ts#L575) and [641](../apps/server/src/services/agent-api.ts#L641) already stage before the mutation transaction. Keep that ordering. The generic artifact path at line 940 also stages files. Keep its actual disposition explicit. A task attachment at line 963 stays an attachment. Do not infer delivery from a work product ID on an artifact. [artifacts.createWithin](../apps/server/src/services/artifacts.ts#L70) can link an existing asset but does not select a delivery revision. Test this distinction. Any new promotion path must restage the original bytes through the same admission function before selecting them.

1. Keep allowlist, size and declared-length checks. Derive the candidate format from the existing extension table and normalized MIME, with explicit aliases for equivalent containers. Never trust the filename as evidence. Reject conflicting recognized labels. An unknown extension cannot relax the allowlist.
2. Store the stream once with `putObject`. Take a stat snapshot of the private staged path. Run inspection against that object, never the mutable agent workspace. Compare file identity, size and change time after inspection and again in the existing commit closure. Preserve the stored digest.
3. Place all failures between object creation and handing back the staged handle inside one cleanup block. On failure discard the object. After handing back the handle preserve the existing transaction-aware `discardUnused` semantics. Do not unlink a file when an uncertain commit may already reference it.
4. Insert facts only in the existing asset insert. Inspection failure must leave no new asset, revision, result binding, review transition or Inbox message. A failed replacement leaves the last good revision untouched. Reuse the existing operation replay behavior. Never cache a rejected attempt as a successful save.

### 2. Byte interpretation belongs to one server module

Add `apps/server/src/services/artifact-inspection.ts`. Export a function and the pure family predicate. No database, actor, company, task, team or prompt dependencies. Use a closed switch over the existing allowed deliverable formats, with an exhaustiveness test against the allowlist. No registry, worker queue or user-authored expression language.

```ts
type AudioSignal = "absent" | "digital_silence" | "signal" | "unknown";
type Facts =
  | { kind: "video"; durationMs: number | null; width: number; height: number;
      audio: AudioSignal; audioStreams: number; peakDbfs: number | null }
  | { kind: "audio"; durationMs: number | null; audio: Exclude<AudioSignal, "absent">;
      audioStreams: number; peakDbfs: number | null }
  | { kind: "pdf"; pages: number }
  | { kind: "image"; width: number; height: number }
  | { kind: "archive"; entries: number }
  | { kind: "text"; syntax: "json" | "csv" | "markdown" | "plain" | "html" };
type InspectionV1 = { version: 1; contentType: string; facts: Facts };

inspectDeliverable(input: {
  path: string; candidateType: string; filename: string | null; signal: AbortSignal;
}): Promise<InspectionV1>
```

Only successful results are persisted. `unknown` describes an optional observation, never unverified container validity. Do not serialize Infinity, NaN, raw probe output, transcript text, paths or arbitrary metadata. The authoritative digest is the existing asset column.

| Format | Admission check | Limits of the evidence |
|---|---|---|
| MP4, MOV, WebM | Use ffprobe for container and streams. Reject unrelated containers, missing real video, cover art alone and invalid dimensions. Decode the selected motion stream with FFmpeg to a null sink, fail on decode errors or zero frames. Use compatible brands for MP4/MOV and verify WebM form separately from generic Matroska | Sharing an FFmpeg demuxer is insufficient to prove exact format. Do not rename mismatched uploads |
| M4A, MP3, WAV and embedded audio | Require decodable samples for audio files. Examine each audio stream independently. Stream decoded PCM into a bounded peak accumulator. No stream means absent for video. All samples exactly zero means digital silence. Any signal records its peak. Never downmix channels for this check | A tone, noise or a whisper can all register signal. A pure tone is a negative control for claims of narration. Do not infer intelligibility or impose a universal loudness threshold |
| PDF | Parse the page tree with a maintained PDF reader in an isolated process, require at least one resolvable page. Reject malformed structure. Report encrypted inputs requiring credentials separately as unsupported | Page count does not establish useful content. Never run PDF scripts or extract text into logs |
| PNG, JPEG, WebP, GIF | Verify actual codec and decode within pixel and frame limits. Record dimensions | No aesthetic judgment |
| JSON, TXT, Markdown, CSV, HTML | Decode UTF-8 strictly, support a UTF-8 BOM, reject binary NULs. Parse JSON. Treat CSV as text without imposing a dialect. Preserve HTML as opaque download | No claims about document completeness, schema, spreadsheet safety or markup rendering |
| ZIP | Parse central directory and validate entry offsets and bounds. Cap entry count. No extraction | No claim that member contents are safe or semantically correct |

The existing [media probe](../packages/media-toolkit/qc/qc.py#L277) extracts timing and dimensions. It does not establish audible content. Reuse the installed FFmpeg tools, not the entire Python authoring environment. Keep existing author-side QC for captions, timing and creative review. Do not require an agent-supplied QC report as proof. Before selecting PDF and ZIP dependencies, demonstrate bounded parsing on the supported packaged server platforms. Do not add a second media toolchain.

### 3. Storage belongs to the immutable asset

Add a nullable `inspection jsonb` column to [flywheel.assets](../packages/db/src/schema.ts#L2945) in the next generated additive migration. Keep the inspection type and runtime decoder in a server-safe shared module so the DB schema and server agree. Validate on write and when reading a version. No index, default, trigger, duplicate digest, separate validation table or update to document bodies.

The existing identity chain is `document_revisions.media_artifact_id → artifacts.asset_id → assets.id + assets.sha256`, scoped by company. A new byte sequence creates a new asset and new inspection. Reusing the identical asset reuses its facts. Changing source evidence alone does not alter file facts or invalidate a good file. Identical bytes uploaded as different assets may be inspected twice. Prefer that small cost to cross-tenant caching.

Do not widen the general asset API or leak facts from private files. For keyed reads only, select inspection by company, asset ID and digest after resolving the exact revision. Use an explicit response field beside the existing file and path. Do not put the field inside the persisted review inventory, operation fingerprint, direction hash or evidence refresh tuple. Unknown or absent historical facts are visibly unavailable, never represented as successful checks. A malformed current inspection is a storage error.

### 4. Fitness belongs to the existing reviewer

A keyed `read_delivery` response for a valid video might include this additional field.

```json
{
  "inspection": {
    "version": 1,
    "contentType": "video/mp4",
    "facts": {
      "kind": "video", "width": 1920, "height": 1080, "durationMs": 60000,
      "audioStreams": 0, "audio": "absent", "peakDbfs": null
    }
  }
}
```

Add the field to the common keyed response before the source-refresh branch at [assignment-delivery.ts:476–483](../apps/server/src/services/assignment-delivery.ts#L476). Omit for inline content. Return null for legacy files lacking observations. Verify MCP serialization and any response schema preserve it. Inventory lists and dashboard queries stay unchanged.

Edit the existing [DELIVERY_REVIEWER](../apps/server/src/runtime/prompt/execution.ts#L12) instruction in place. Proposed wording follows.

> Compare each file’s inspection facts with the request. Verify any requirement the facts cannot establish by examining the file. If a requirement is unmet or you cannot verify it, identify the affected result and what needs correction.

Use the existing request-changes path with the affected key. Do not add a second opinion, extra confirmation tool, checklist acknowledgement or parsing of the user’s prose. Keep [completionCriteria](../packages/shared/src/api/assignment-delivery.ts#L10) as text. A deliberately dishonest reviewer can still accept a valid silent file. Record that explicitly in tests instead of claiming a hard guarantee.

## Operational constraints

- Run probes in a restricted process with no shell, no network, no inherited secrets, read-only input and no access to unrelated files. Pass only the staged object. Restrict protocols and demuxers, disallow playlists and external references. Protocol restrictions alone do not prevent reading other local files. Require actual isolation before enabling untrusted decoders.
- Initial limits for measurement are two concurrent probes per server, bounded waiting, 30 seconds total per file, 512 MiB per process, 64 KiB of structured output, 40 megapixels per image and 10,000 archive entries. Stream PCM without buffering it. On timeout, abort or client cancellation, terminate the child and clean up the staged object. Benchmark on the existing 250 MiB ceiling and representative long media before adopting these numbers. An exceeded resource budget does not prove corruption.
- Invalid bytes or type mismatch use the existing validation error with a safe reason and field. Example message — “The file ends in .mp4, but it contains no readable video. Export it again and save the new file.” Missing tooling, isolation failure or timeout returns a retryable service error identifying the unavailable check. Never tell the agent to recreate valid content because infrastructure failed. Never silently accept uninspected bytes when a mandatory probe is unavailable.
- Verify server-side tool availability independently of the author’s environment. A missing video binary must not prevent PDF or text uploads. Log format, duration of inspection, byte count and outcome without content or raw subprocess errors. No extra user-facing notification.

## Alternatives and rollout

Review-time probing avoids a schema change but repeats expensive work, arrives after acceptance into storage and risks executing under review locks. A separate validation workflow would duplicate review state and retries. The proposed nullable asset field keeps the observation with the bytes and uses existing authorization and rollback boundaries.

1. Establish regression fixtures on the current implementation. Inventory all writers of revision media links, including restore and legacy paths. Verify deployment support for decoder isolation and measure latency before enforcing inspection.
2. Ship the additive nullable column and tolerant readers first. Run migration checks on fresh and restored databases with the actual predecessor. The separate 0230, 0232 and 0235 release holds remain in force.
3. Deploy new writers together after draining older writers. New deliverable bytes require inspection. Existing assets remain readable and existing approved revisions remain valid. Restoration of an old revision preserves its original inspection status. Do not inspect historical assets inside a read transaction or silently claim historic coverage.
4. Rollback to an older compatible writer leaves existing facts intact but loses enforcement for its new writes. Identify the affected interval and verify those assets separately before claiming continuous coverage. No destructive backfill.

## Acceptance tests and rejection criteria

| Test | Required evidence |
|---|---|
| Real malformed fixtures | Text renamed MP4 or PDF fails before asset insert through workspace and multipart entry. Valid file with wrong declared family fails. A damaged replacement preserves the prior review and library item |
| Media matrix | Video without sound, digital silence, tone, very quiet signal, opposite-phase stereo, multiple tracks, cover art only, truncated media, missing decoder. Compare facts with independently generated fixtures |
| Document matrix | One- and two-page PDFs, encrypted and corrupt PDF, renamed PNG, malformed JSON, valid empty text, ZIP with invalid offsets. Test HTML and SVG download safety separately |
| Review semantics | Same silent fixture with explicit silent and narrated requests. Scripted reviewer sees identical facts. Real reviewer should accept silent and request changes for narrated. Test whether a tone fools the reviewer. Report behavior independently from structural enforcement |
| Identity and concurrency | Replace workspace file after staging, tamper with stored bytes, retry save after lost response, roll back a failed transaction, change only supporting evidence, restore older revision, reference a peer’s asset. No stale facts, mismatched tenant, repeated release or orphaned staged object |
| Cost and containment | Measure probe counts and lock time. Decode once per newly staged file, zero times for reads and completion. Verify no network or unrelated local-file access. Test timeout, cancellation, cap exhaustion and cleanup |
| Generality | Run normal marketing and competitive assignments, a file-based assignment outside video, direct Inbox delivery and the existing video catalog. No added tasks, approvals or lookbacks. An inline document remains independent of FFmpeg |

Reject the implementation if it introduces business-function branches, duplicates the MIME-family decision, executes a decoder during completion, mutates approved history, treats unavailable evidence as success, or claims that audio presence proves narration. Removing the byte inspection call must make malformed-file tests fail. Removing fact propagation must fail keyed-read tests even if the reviewer returns acceptance.
