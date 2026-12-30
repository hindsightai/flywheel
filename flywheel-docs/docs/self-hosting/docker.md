---
title: Run Flywheel with Docker
description: Use this when you want to run Flywheel in a container on a machine you control.
---

This page shows how to run the published Flywheel image as one container.

One container runs embedded Postgres, Embedded Hindsight, the API server, the web app, a Chromium browser for agents, and the Claude Code and Codex CLIs. All data is in one volume mounted at `/data`.

## Before you start

You need:

- Docker.
- A clone of the repository, for the seccomp profile in `docker/browser/seccomp.json`.
- An API key from Anthropic, OpenAI or Gemini for the memory model, or an Ollama server.
- A Claude or ChatGPT subscription, or an Anthropic or OpenAI API key, for the coding agent.
- Several GB of free disk space. The memory service downloads its models on the first start.

## Pull the image

Each release publishes `ghcr.io/hindsightai/flywheel` for `amd64` and `arm64`:

| Tag | Contents | Use |
| --- | --- | --- |
| `<version>` | Flywheel, Embedded Hindsight, Chromium, Claude Code and Codex | One container, on this page |
| `<version>-runtime` | The same without Hindsight | [Kubernetes](kubernetes.md), with a separate Hindsight |

A pre-release moves the tags `next` and `next-runtime`. A release moves `latest` and `latest-runtime`. Pin a version tag to keep the same build across deployments. For example:

```sh
IMAGE=ghcr.io/hindsightai/flywheel:0.1.1-next.294
docker pull "$IMAGE"
```

The list of versions is on the [package page](https://github.com/orgs/hindsightai/packages/container/package/flywheel).

### Build the image yourself

To run code that is not released, build the image from the root of the repository:

```sh
pnpm install
scripts/build-app-image.sh -t flywheel:local
```

You need Node.js 22.19.0 or newer and pnpm 10. `build-app-image.sh` runs `pnpm build`, packs the CLI package and builds `docker/app/Dockerfile`. It passes its arguments to `docker build`. To build from a release tarball of `@hindsightai/flywheel`, set `FLYWHEEL_APP_TARBALL` to the path of the `.tgz` file. The script then skips `pnpm build`.

Set `IMAGE=flywheel:local` in the shell where you start the container.

## Start the container

Create a volume and start the container:

```sh
docker volume create hindsight-data
docker run -d --name flywheel --restart unless-stopped \
  -p 127.0.0.1:8080:8080 --shm-size=1g \
  --security-opt "seccomp=$(pwd)/docker/browser/seccomp.json" \
  -e FLYWHEEL_DEPLOYED_IMAGE="$IMAGE" \
  -v hindsight-data:/data "$IMAGE"
```

Run this from the root of the repository, so `$(pwd)` finds the seccomp profile. Chromium in the container needs four namespace system calls that Docker's default seccomp profile refuses. The profile in `docker/browser/seccomp.json` is Docker's default plus those four calls.

Only one container can use a volume at a time. A second container on the same volume exits with "Another container owns this instance volume."

On the first start, the start script runs `flywheel onboard --yes` and writes its output to `/data/.flywheel/default/onboard.log`. Onboarding makes the secrets key, the access token and `config.json`. Later starts skip onboarding.

The health check allows 25 minutes for the first start. Check it with:

```sh
docker inspect -f '{{.State.Health.Status}}' flywheel
```

It prints `starting`, then `healthy`.

## Variables

Pass these variables with `-e NAME=value` on `docker run`. Harness update checks use `FLYWHEEL_DEPLOYED_IMAGE` on each start. Onboarding reads the other variables on the first start.

| Variable | Default | Effect |
| --- | --- | --- |
| `FLYWHEEL_DEPLOYED_IMAGE` | None | The tag or digest passed to Docker. Flywheel checks it against the published harness manifest. Custom images and older images without a manifest show unknown update status. |
| `FLYWHEEL_PUBLIC_URL` | `http://localhost:8080` | The address people use to reach Flywheel. It must start with `https://` unless the host is `localhost`, `127.0.0.1` or `[::1]`. Onboarding fails on any other `http://` address. |
| `FLYWHEEL_HINDSIGHT_URL` | None | An existing Hindsight server. Onboarding uses it when it answers. See [Use an existing Hindsight server or Hindsight Cloud](existing-hindsight.md). |
| `FLYWHEEL_DATABASE_URL` | None | A Postgres database to use in place of embedded Postgres. |

For every other setting, see the [Configuration reference](configuration.md).

## Ports

The container publishes one port, 8080. A Caddy server inside the container sends `/api/*`, `/mcp*`, `/healthz` and a few setup paths to the API server. It sends every other path to the web app. Postgres, the memory service and the browser listen on loopback ports inside the container. The command above publishes 8080 on `127.0.0.1` of the host only.

## Where data lives

The image sets `HOME=/data` and `FLYWHEEL_HOME=/data/.flywheel`. The instance directory is `/data/.flywheel/default`.

| Path in the container | Contents |
| --- | --- |
| `/data/.flywheel/default/config.json` | Ports, database, memory service and public address |
| `/data/.flywheel/default/.env` | API keys and the access token |
| `/data/.flywheel/default/secrets.key` | The key that encrypts the organization's stored secrets |
| `/data/.flywheel/default/postgres` | The embedded Postgres data |
| `/data/.flywheel/default/logs` | `supervisor.log`, `server.log`, `web.log`, `memory.log`, `postgres.log` |
| `/data/.flywheel/default/onboard.log` | The output of the first start's onboarding |
| `/data/browser` | Browser profiles |
| `/data` | The Claude Code and Codex sign-ins, and model caches |

The volume holds both Postgres clusters. Treat the volume and every copy of it as private.

The application runs as UID 1000. A named volume gets the right owner on its own. For a bind mount, give UID 1000 write access to the directory first.

## Open Flywheel

The container always asks for an access token. Print the link:

```sh
docker exec flywheel flywheel access-token
```

You see "This instance asks for an access token. Share this link:" and a link that ends in `/?token=` and the token. Open the link once in each browser.

To make a new token, run `docker exec flywheel flywheel access-token --new`, then `docker restart flywheel`. Links with the old token stop working.

## Choose the memory model

Onboarding in the container does not choose a model for Embedded Hindsight. Until you choose one, memory learns nothing from runs. Run:

```sh
docker exec -it flywheel flywheel configure --memory embedded
```

It asks "Which model should Embedded Hindsight use to learn from runs?". For Anthropic, OpenAI or Gemini, it then asks for the API key and the model name. For Ollama, it asks for the address and the model. It saves an API key as `HINDSIGHT_API_LLM_API_KEY` in `/data/.flywheel/default/.env`. Then restart the container with `docker restart flywheel`.

## Sign in a coding agent

The image includes Claude Code and Codex. Their sign-ins are stored under `/data`, so they survive a new container.

In the web app, a banner says "No agent can run yet" until a coding agent is signed in. Click **Set up**. The dialog **Sign in to a harness** opens.

- For Claude Code, select its tile and click **Sign in**. Click **Open the sign-in page**, sign in, and paste the code into **Code**. Click **Finish sign-in**.
- For Codex, run `docker exec -it flywheel codex login --device-auth`. It prints a code and an address to open in any browser. Then click **Check again**.
- For an API key, click **Use an API key instead**, paste the key into **API key** and click **Save key**.

To sign in to Claude Code from a terminal instead, run `docker exec -it flywheel claude auth login`. [Agent harnesses](../concepts/harnesses.md) covers how each harness signs in and what it costs.

## Stop, start and read logs

| Task | Command |
| --- | --- |
| Stop | `docker stop -t 60 flywheel` |
| Start | `docker start flywheel` |
| Restart | `docker restart flywheel` |
| Messages from the start script | `docker logs flywheel` |
| Follow the supervisor log | `docker exec flywheel flywheel service logs -f` |

## Upgrade the image

1. Back up the volume. See [Back up and restore](backup-restore.md).
2. Pull the new version:

   ```sh
   docker pull ghcr.io/hindsightai/flywheel:<new version>
   ```

   If you build the image yourself, run `git pull` and build it again.

3. Remove the old container:

   ```sh
   docker stop -t 60 flywheel
   docker rm flywheel
   ```

4. Set `IMAGE` to the new tag or digest and repeat the start command with the existing volume. It passes the same image reference to Docker and `FLYWHEEL_DEPLOYED_IMAGE`.

The new version migrates the database when it starts. To go back to the old version after a migration, start the old image on a copy of the backup.

## Optional media tools

The image includes ffmpeg and Chromium. To install the other media tools, run `docker exec -it flywheel flywheel media install`. Leave disk space in the container for the downloads.

## The Compose file

[`docker/compose.yaml`](https://github.com/hindsightai/flywheel/blob/develop/docker/compose.yaml) does not run Flywheel. Its default service is a Postgres for developers who set `FLYWHEEL_DATABASE_URL` to a database they control. The container on this page does not need it.
