---
title: Back up and restore
description: Use this to take a backup of a Flywheel instance that you can restore on the same or another machine, and to restore it.
---

This page shows how to back up a Flywheel instance and restore it. The commands use the instance `default`. For another instance, replace `default` in each path.

## What the built-in backups hold

Flywheel takes two kinds of backup on its own. Neither one is a full backup.

| Backup | Where it goes | What it holds |
| --- | --- | --- |
| The backup that `flywheel update` and `flywheel rollback` take | `~/.flywheel/default/upgrade-backups/<version>-<time>/` | The embedded Postgres data directory, the Embedded Hindsight data, `config.json`, `secrets.key`, `.env` and `assets/`. The last 3 stay. |
| **Back up now** on the **This instance** page | `~/.flywheel/default/backups/flywheel-<time>.dump` | A `pg_dump` of the Flywheel database. Nothing else. |

The backups that `update` and `rollback` take hold `secrets.key`, so a rollback can still decrypt stored secrets. They do not hold agent workspaces. They hold `assets/` only when attachments are not on shared storage. They hold the database only when it is embedded. They hold the memory data only for Embedded Hindsight. They copy no Hindsight Cloud data and no data of a Hindsight server you run yourself. [Troubleshoot, update and roll back](troubleshoot-update-rollback.md) describes when these backups run.

To take a database dump from the web app, open **Settings**, then **Advanced**, then **Instance settings**. Under **Database backups**, select **Back up now**. The server runs `pg_dump` from its `PATH`. Neither the CLI nor the container image installs `pg_dump`. Without it the backup shows **Failed**. The embedded database runs PostgreSQL 18, so `pg_dump` must come from PostgreSQL 18 or newer. **Backups to remember** sets how many backups the list shows. Flywheel never deletes a dump file.

## What to back up

| Data | Where it is |
| --- | --- |
| The Flywheel database | `~/.flywheel/default/postgres/`, or your external Postgres |
| The secrets key | `~/.flywheel/default/secrets.key`, or `FLYWHEEL_SECRETS_KEY` in your deployment |
| Overrides and API keys | `~/.flywheel/default/.env` |
| Ports, database mode and memory mode | `~/.flywheel/default/config.json` |
| Attachments | `~/.flywheel/default/assets/`, or the directory in `FLYWHEEL_SHARED_ASSET_DIR` |
| Files agents write | `~/.flywheel/default/workspaces/` |
| Browser profiles of agents | `~/.flywheel/default/browsers/profiles/` |
| Embedded Hindsight data | `~/.pg0/instances/<pg0Instance>/`. With the Docker runner, the Docker volume `<pg0Instance>-memory`. |

`<pg0Instance>` is `hindsight.pg0Instance` in `config.json`. For a new instance it is `flywheel-<instance>`, so `flywheel-default`. When `hindsight.runner` in `config.json` is `docker`, the memory data is in the volume.

Hindsight Cloud keeps its own data. For a Hindsight server you run yourself, back it up as that server's documentation says. The same applies when you set `HINDSIGHT_API_DATABASE_URL` to move the Embedded Hindsight data to another database.

### Keep the secrets key apart

A copy that holds both the secrets key and the database gives full access to every stored credential. So:

- **Backups that leave the machine do not hold the key.** The steps below leave `secrets.key` out of each archive. Save the key once, in a password manager or a secrets store, apart from the archives.
- **The `update` backups hold the key.** A rollback must decrypt the secrets that the old version stored. These backups stay in `upgrade-backups/` on the same machine, next to the live key. Flywheel creates each one with mode `0700` and writes the key with mode `0600`. They give nobody access that the live instance does not already give.
- **Do not copy `upgrade-backups/` off the machine.** A tool that backs up the whole home directory copies it, and the live key too. Exclude `~/.flywheel` from such a tool, or encrypt its copies.

A database backup without the key restores everything except the stored secrets. See [If the secrets key is lost](#if-the-secrets-key-is-lost).

`.env` can hold API keys in plain text, such as `FLYWHEEL_CLAUDE_API_KEY` and `CODEX_API_KEY`. Store every archive as privately as the instance.

## Back up a local install

Prerequisite: an instance that `flywheel onboard` set up, with embedded Postgres and Embedded Hindsight.

1. Note the version that runs:

   ```sh
   flywheel --version
   ```

2. Stop the instance:

   ```sh
   flywheel stop
   ```

3. Stop the Hindsight database. Its cluster can keep running after the memory service stops.

   ```sh
   uvx --from pg0-embedded pg0 stop --name flywheel-default
   ```

4. Check that both databases stopped. Postgres removes `postmaster.pid` when it stops.

   ```sh
   ls ~/.flywheel/default/postgres/postmaster.pid ~/.pg0/instances/flywheel-default/data/postmaster.pid
   ```

   You see "No such file or directory" for both files.

5. Copy the instance directory and the memory data into one archive, without the secrets key and the `update` backups:

   ```sh
   tar -czf ~/flywheel-backup.tgz -C ~ \
     --exclude .flywheel/default/upgrade-backups \
     --exclude .flywheel/default/secrets.key \
     .flywheel/default .pg0/instances/flywheel-default
   ```

   The first time, save `~/.flywheel/default/secrets.key` in your password manager or secrets store. The key does not change, so one copy serves every archive.

6. Start the instance again:

   ```sh
   flywheel start
   ```

Move the archive off the machine.

## Back up a Docker install

The container keeps all of its data in the volume mounted at `/data`. That includes both Postgres clusters, `secrets.key`, `.env`, `config.json`, attachments and browser profiles. The key is at `/data/.flywheel/default/secrets.key`. See [Run Flywheel with Docker](docker.md).

1. Stop the container so both databases stop:

   ```sh
   docker stop -t 60 flywheel
   ```

2. Copy the volume into an archive in the current directory, without the secrets key:

   ```sh
   docker run --rm -v hindsight-data:/data:ro -v "$PWD":/backup busybox \
     tar -czf /backup/flywheel-data.tgz -C /data \
     --exclude ./.flywheel/default/secrets.key \
     --exclude ./.flywheel/default/upgrade-backups .
   ```

   The first time, copy the key out:

   ```sh
   docker run --rm -v hindsight-data:/data:ro -v "$PWD":/backup busybox \
     cp /data/.flywheel/default/secrets.key /backup/secrets.key
   ```

   Save `secrets.key` in your password manager or secrets store, then delete the file from the current directory.

3. Start the container:

   ```sh
   docker start flywheel
   ```

## Back up an external database

With an external database, the CLI cannot copy it. Dump it with `pg_dump` while Flywheel runs or while it is stopped.

1. Dump the database in the custom format:

   ```sh
   pg_dump --format=custom --no-owner --file flywheel.dump "$FLYWHEEL_DATABASE_URL"
   ```

2. Copy `.env`, `config.json`, `assets/` and `workspaces/` from the instance directory. Save `secrets.key` apart from them, as in [Keep the secrets key apart](#keep-the-secrets-key-apart). When the deployment sets `FLYWHEEL_SECRETS_KEY`, save that value instead of the file.

3. Back up the memory data. With Embedded Hindsight, follow the local steps for `~/.pg0/instances/<pg0Instance>`.

On Kubernetes, the database is external. Dump it as above. Copy the `flywheel-instance` volume. Save `FLYWHEEL_SECRETS_KEY` from the `flywheel-runtime` Secret apart from the dump and the volume copy. See [Deploy on Kubernetes](kubernetes.md).

## Restore a local install

Restore with the same Flywheel version that took the backup. A copy of the Postgres data directory works only with the same Postgres version.

1. Stop the instance and the Hindsight database, and check that both stopped, as in steps 2 to 4 of the backup.

2. Move the current data aside:

   ```sh
   mv ~/.flywheel/default ~/.flywheel/default.before-restore
   mv ~/.pg0/instances/flywheel-default ~/.pg0/instances/flywheel-default.before-restore
   ```

3. Extract the archive, and put the saved key back with mode `0600`:

   ```sh
   tar -xzf ~/flywheel-backup.tgz -C ~
   install -m 600 /path/to/saved/secrets.key ~/.flywheel/default/secrets.key
   ```

4. Check the files:

   ```sh
   flywheel doctor config secrets
   ```

   Both lines start with ✓.

5. Start the instance:

   ```sh
   flywheel start
   ```

To restore on a new machine, extract the archive into the home directory of the account that runs Flywheel and put the key back. Then run `flywheel onboard`. It keeps the restored `config.json` and `secrets.key`, installs the background service and starts the instance.

Delete the `.before-restore` directories once the restored instance works.

## Restore a Docker install

1. Stop the container:

   ```sh
   docker stop -t 60 flywheel
   ```

2. Put the saved key in the current directory as `secrets.key`. Empty the volume, extract the archive into it and put the key back:

   ```sh
   docker run --rm -v hindsight-data:/data -v "$PWD":/backup busybox \
     sh -c 'find /data -mindepth 1 -delete && tar -xzf /backup/flywheel-data.tgz -C /data &&
       k=/data/.flywheel/default/secrets.key &&
       cp /backup/secrets.key "$k" && chmod 600 "$k" &&
       chown "$(stat -c %u:%g /data/.flywheel/default/config.json)" "$k"'
   ```

   Delete `secrets.key` from the current directory.

3. Start the container:

   ```sh
   docker start flywheel
   ```

The container skips onboarding when the volume already holds `secrets.key` and `config.json`. Put the key back before you start the container. Without it, the container writes a new key, and the stored secrets cannot be decrypted.

## Restore an external database

1. Stop Flywheel.

2. Restore the dump:

   ```sh
   pg_restore --clean --if-exists --no-owner --dbname "$FLYWHEEL_DATABASE_URL" flywheel.dump
   ```

3. Put back `secrets.key`, `.env`, `config.json`, `assets/` and `workspaces/`, or set `FLYWHEEL_SECRETS_KEY` to the saved value.

4. Start Flywheel. The server applies pending database migrations when it starts.

## If the secrets key is lost

Flywheel encrypts each stored secret with the secrets key. [Data and privacy](../concepts/data-and-privacy.md) describes the encryption. With a missing or different key, the server cannot decrypt any stored secret. Each read fails with "Could not decrypt: wrong key or tampered value".

With the wrong key:

- Every tool call, connection and agent that needs a stored credential, API key or OAuth token fails.
- Agent runs fail when the organization stores a harness sign-in, such as `CLAUDE_CODE_OAUTH_TOKEN` or `ANTHROPIC_API_KEY`.
- Tool calls that wait for approval cannot be approved, because their arguments are sealed with the key.
- Embedded Hindsight cannot read a model key stored in the organization. It starts with no model unless `HINDSIGHT_API_LLM_API_KEY` is in `.env`.

Tasks, documents, runs and memory are not encrypted with the key. They stay readable.

Nothing recovers the old key. When `secrets.key` is missing, `flywheel onboard` writes a new one. The container does the same on its next start. Then enter each secret again. See [Store and use secrets](../how-to/secrets.md) and [Connect an account](../how-to/connect-an-account.md).
