# Release notes

One section for each version, newest first. Each section starts `## <version>`. Each line is one change that a person
can see, in plain words. A section can end with a line that starts `Before you upgrade:`.

`node scripts/release.mjs` copies the section of the new version into `releaseNotes` in `package.json`.
The release workflow publishes `@hindsightai/flywheel` to public npm using the repository secret `NPM_TOKEN`.
Use an npm automation credential with publish access to that package.

## 0.1.1

- Install Flywheel on your machine and sign in with Claude Code or Codex. Onboarding checks that the background service can use the harnesses you set up.
- Start with a team from the catalog or describe an outcome for a custom team. The lead can delegate work and ask for your input when a decision needs you.
- Follow work in progress, review requests in the Inbox, and find completed deliverables in Published work.
- Track results over time and use lookbacks to help your team learn from outcomes and feedback.

Before you upgrade: Back up your instance. This release changes the database schema. To return to an earlier preview, restore the backup you made before upgrading.
