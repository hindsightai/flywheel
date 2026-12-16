# Portable catalog verification

The catalog migration covers 18 shipped team packages. The [conversion ledger](../../../../packages/skills-catalog/test/legacy-catalog-releases.json) records each original alias, immutable release digest and default definition digest. The parity suite compiles the package, compares its result with the historical digest and checks the skills supplied to the team.

| Path | Verified outcome |
|---|---|
| Stock installation | The packed CLI installed all 18 releases from distribution files. Replaying a support install returned the original team. |
| Selective setup | A browser test created a support team without email or the weekly review, then added the review through team settings. A scratch team attached the same package through the API. |
| Service update | A running support-only instance retained the team and active revision through a managed update, automatic recovery from a deliberately failed update, and an explicit rollback. These paths created no host media environment. |
| Dashboard | Eight Chromium desktop/mobile comparisons covered the chart and controls, deliverable gallery, missing readings and empty inventory. |
| Stock video | Fresh and legacy installations produced 1080 × 1920 H.264 video with AAC audio. Both ran for 37.433333 seconds and produced identical captions. Each retrieved file matched its source. The example triggered the motion warning and two colour/color transcript differences on both installations. The receipt includes the two different MP4 hashes. |
| Independent renderer | The integration test uses a simulated jobs/v1 provider to check scoped access, idempotent submission, recovery and artifact retrieval. Live GPU verification requires an authorized worker connection and spending limit. |

## Reproduce

- Run `pnpm check` with a disposable PostgreSQL database available at `FLYWHEEL_DATABASE_URL`.
- Run `pnpm e2e catalog-start.spec.ts team-dashboard-parity.spec.ts` with the fake harness and test database.
- Build the packed CLI with `pnpm build` and run `node scripts/verify-install.mjs --managed --upgrade` with the verification environment described in that script.
- Use the [fixed-input video smoke](portable-video.ts) with a packed CLI and disposable legacy media installation. The fixture selects local narration explicitly. [Recorded stream, caption and retrieval measurements](portable-video-receipt.json)
