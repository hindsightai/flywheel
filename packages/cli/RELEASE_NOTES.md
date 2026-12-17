# Release notes

One section for each version, newest first. Each section starts `## <version>`. Each line is one change that a person
can see, in plain words. A section can end with a line that starts `Before you upgrade:`.

`node scripts/release.mjs` copies the section of the new version into `releaseNotes` in `package.json`.
The release workflow publishes `@hindsightai/flywheel` to public npm using the repository secret `NPM_TOKEN`.
Use an npm automation credential with publish access to that package.

## 0.1.0

- The first version you can install with one command.
