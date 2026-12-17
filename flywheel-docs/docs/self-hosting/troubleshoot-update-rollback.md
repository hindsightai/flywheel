---
title: Troubleshoot, update and roll back
description: Use this when Flywheel does not start or behave as expected, when a new release is out, or when a release must be undone.
---

This page covers four tasks on an instance that `flywheel onboard` set up. The commands below use `flywheel`. Run them as `npx @hindsightai/flywheel <command>`, or with the launcher at `~/.flywheel/bin/flywheel`. Add `--instance <id>` for an instance other than `default`.

## Stop, start and check the background service

Use these commands to control the instance and see whether it runs.

1. Check the service:

   ```sh
   flywheel service status
   ```

   The first line gives the service name, whether it is installed, and whether it runs, with its process ID. The next lines give the path of the service definition, and whether the web app and the API answer.

2. Stop, start or restart the instance:

   ```sh
   flywheel stop
   flywheel start
   flywheel restart
   ```

   With a background service installed, these commands act on the service. `flywheel stop` also stops a copy that `flywheel start` runs in a terminal. With no service installed, `flywheel start` and `flywheel restart` run the instance in your terminal.

3. Read the supervisor log:

   ```sh
   flywheel service logs -f
   ```

   This prints the last 50 lines of `~/.flywheel/default/logs/supervisor.log` and follows new lines. The same directory holds `server.log`, `web.log`, `memory.log` and `postgres.log`.

To remove the service and keep the data, run `flywheel service uninstall`. To install it again, run `flywheel service install`.

## Run doctor and fix what it reports

Use `doctor` when the instance does not start or does not behave as expected.

1. Run the checks:

   ```sh
   flywheel doctor
   ```

   Each line starts with ✓ for a pass, `!` for a warning, or ✗ for a failure. Under a warning or a failure, `doctor` prints the fix. The last line counts passes, warnings and failures. `doctor` exits 1 when a check fails.

2. Do the fix that `doctor` printed for the first failure, then run `doctor` again.

3. To run some checks only, give their IDs:

   ```sh
   flywheel doctor hindsight ports
   ```

   Add `--json` to get the results as JSON.

`doctor` runs these checks in this order. The `config` check always runs. When there is no usable `config.json`, the checks after it print nothing.

| ID | What it checks | Fix that `doctor` prints |
| --- | --- | --- |
| `node` | Node is 22.19.0 or newer. | Install Node 22 LTS from nodejs.org. |
| `config` | `config.json` exists and is valid. | Run `flywheel onboard`. For an invalid file, fix the fields it lists, or delete the file and onboard again. |
| `secrets` | `secrets.key` exists, holds 64 hex characters, and has mode 0600. | Run `flywheel onboard`, or `chmod 600` on the file. |
| `access` | The web app asks for an access token when the instance has a public address. A missing token is a warning. | Run `flywheel access-token`, then restart. |
| `postgres` | The database answers. | Start the instance, or start the external database. |
| `hindsight` | The memory service answers. For Embedded Hindsight, it also checks the memory model key and the memory data directory. For Hindsight Cloud, it checks that an API key is set. | Start the instance. For a missing model, run `flywheel configure --memory embedded`. For Hindsight Cloud, run `flywheel configure --memory cloud`. |
| `harnesses` | Each coding agent on this computer is installed and signed in. It fails when no coding agent can run agents. On Linux it also runs a command in the Codex sandbox. | Run `claude auth login` or `codex login`, or install a coding agent. |
| `browser` | A browser for agents exists. On Linux it lists missing shared libraries. It reports whether Chrome runs with its sandbox. | Run `flywheel browser install`. |
| `media` | Each part of the media toolkit is installed, its commands run, and an image backend is ready. | Run `flywheel media install`. |
| `media-tools` | The tests of each media tool pass, and the video engine renders its example. Runs only when you give its ID, because it takes minutes. | Run `flywheel media install`, or run the failed test and read its output. |
| `service` | The background service is installed and runs. | Run `flywheel service install` or `flywheel service start`. |
| `ports` | The web, API, database and memory ports are free, or the instance itself uses them. | Stop the program on the port, or change the port in `config.json`. |

When a check says to start the instance, `doctor` gives `flywheel service start` if a service is installed. Otherwise it gives `flywheel start`.

## Update to a new release

Use `update` to install the newest version on your release channel.

Before you start:

- With an external database, back it up yourself. Then add `--skip-backup` to the update.
- The backup needs free disk space of twice the size of the data.
- Only one instance in the home can have a background service. `update` refuses to run when more than one has.

1. Check for a new version:

   ```sh
   flywheel update --check
   ```

   You see "Flywheel `<version>` is available" or "Flywheel `<version>` is the newest version on the latest channel."

2. Run the update:

   ```sh
   flywheel update
   ```

   `update` prints the release notes and asks "Install `<version>` now?". Add `--yes` to skip the question. Without a terminal, `--yes` is required.

`update` then does these steps:

1. Downloads the new version and installs its dependencies. A failure here changes nothing.
2. Sets up the browser for the new version.
3. Pauses new work and waits for running agent runs to finish. The wait is 30 minutes. Change it with `--wait-minutes`. With `--no-wait`, running work stops now, and the new version retries each stopped run once.
4. Stops the service and waits for both databases to stop.
5. Backs up the database, the memory data, `config.json`, `secrets.key`, `.env` and `assets/` to `~/.flywheel/default/upgrade-backups`. See [Keep the secrets key apart](backup-restore.md#keep-the-secrets-key-apart).
6. Switches to the new version and starts the service.
7. Waits up to 5 minutes for the new version to report healthy, then lets new work start.

When the new version does not become healthy, `update` restores the backup and starts the old version. It prints "Flywheel `<version>` is running again" and the path of `server.log`. It exits 1.

If running work does not finish in time, `update` changes nothing and lets new work start again.

`update` keeps the last 3 versions and the last 3 backups.

To follow the `next` channel from now on, run `flywheel update --channel next`.

With no background service, `update` installs the new version and tells you to start it with `flywheel start`. It takes a backup only when the instance is stopped.

## Roll back to the previous release

Use `rollback` to return to the version before the last update.

1. Run the rollback:

   ```sh
   flywheel rollback
   ```

   `rollback` asks "Go back to `<version>`? Your data returns to the backup of `<date>`. Work since then is lost." Add `--yes` to skip the question.

`rollback` waits for running work, stops the service, backs up the current data, restores the backup that the last update took, and starts the previous version. When the previous version does not become healthy, it restores the current data and starts the current version again.

Variants:

| Situation | Command |
| --- | --- |
| Keep the data written since the update | `flywheel rollback --keep-data` |
| The database is external | `flywheel rollback --keep-database` |
| Do not wait for running work | `flywheel rollback --no-wait` |

`--keep-data` copies and restores nothing. `rollback` refuses `--keep-data` when a release after the previous version changed the database schema in a way the previous version cannot read.

With `--keep-database`, the external database keeps the schema of the current version. Back it up and restore it yourself if needed.

After a rollback, the installed version has no previous version. A second `rollback` does nothing. To return to the newer version, run `flywheel update`.

`rollback` prints "There is no version to go back to" when no update ran on this install. It prints "There is no backup from `<version>`" when the backup is missing.
