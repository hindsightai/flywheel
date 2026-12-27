# Artifact inspection verification · 27 December 2026

[Design](artifact-inspection-design.md) · branch `refactor/authority-delegation-delivery` · implementation `67119b09e`, `0dc8253c2`, `8fcc0b612`

## What was proven

- Baseline probes delivered plain text named MP4 and PDF, a silent MP4, a zero-signal audio track and a tone when a scripted reviewer accepted them. A required video family rejected the PDF label only.
- New tests reject the malformed media at the assignment endpoint without inserting a product or asset, and at the multipart endpoint without inserting an asset. Valid video from the catalog returns stream facts to the reviewer. The empty-team HTML test reads the original stored file and its facts after the workspace copy changes. Inline results omit inspection.
- FFprobe plus FFmpeg distinguished missing audio, digital silence and signal, including opposite-phase stereo and multiple audio tracks. Standalone probes exercised PNG, JPEG, GIF, WebP, MOV, WebM, M4A, MP3, WAV, MP4 and PDF. The corrected PDF probe walks page references and rejects a missing page object. ZIP inspection checks structure without extraction.
- Four isolated signed-in Claude CLI decisions used the reviewer instruction and actual inspection output. The same silent file was accepted for a silent request and returned for changes when narration was required. Digital silence failed the audible request. A tone failed to establish narration. These were prompt-level decisions without additional tools, not four live assignment completions. A reviewer can still accept a structurally valid file that fails a subjective requirement.
- On this Mac the sandbox could read the input, but could not open an adjacent file, append to the input or bind a socket. A padded 250 MiB MP4 took 595 ms to inspect. A 90-second synthetic 1080p clip with one audio track took about 2.5 seconds including CLI startup. Neither is a production load benchmark.
- A restored pre-0236 database was exercised inside a rolled-back transaction. The existing row survived unchanged and a prepared older insert worked before and after the migration. Both legacy rows had null inspection. The migration guard reported the five existing violations in 0230, 0232 and 0235, none in 0236.

## Regression evidence

The full server run passed 5,994 tests with 33 skipped. Shared passed 740, agent MCP 186 and skills catalog 431. Server, shared and database typechecks and lint on changed TypeScript files passed. The first run exposed test fixtures that represented different files using arbitrary strings. The replacement fixtures preserve distinct digests and byte-range assertions.

Two signed-in teams ran sequentially on the local trial server started during implementation, before the final sandbox and cancellation refinements. [Marketing](http://localhost:3305/c/marketing-cutover-30/teams/marketing/published) produced 12 results. [Competitive](http://localhost:3305/c/competitive-cutover-25/teams/new-team/published) produced four separate results for Mem0, Zep, Cognee and Letta. Each result had its own release revision and completed lookback. Both passed database, review ordering, library reader and Inbox link checks. Neither team created a binary asset. These runs establish inline regressions only. They do not rate the business value of the copy. The server was restarted on the final code with scheduling off.

## Deployment hold

Do not roll out on an untested host. This Mac used sandbox-exec, FFmpeg, FFprobe, pdfinfo and Python 3. Darwin memory enforcement samples RSS, so it cannot guarantee a hard allocation ceiling. Linux needs Bubblewrap, user namespaces and prlimit in addition to the decoder programs. The local Docker environment denied unprivileged namespace creation. Installing the packages does not fix that restriction. No Linux binary inspection pass is claimed. Do not run the decoders unsandboxed or grant privileged container access. Unsupported binary inspection returns a retryable service failure. Plain UTF-8 text, CSV, Markdown and opaque HTML use streaming validation and do not require the external sandbox. JSON and ZIP use isolated Python.

Before release run the inspection suite inside the actual target security profile, including network isolation, file access, cancellation and malformed media. Retain the existing [migration hold](../packages/db/assignment-upgrade.md).
