---
title: Run Flywheel on a server
description: Follow this when you want Flywheel on a Linux server that you and others open from a browser.
---

In this tutorial you pull the Flywheel image on a Linux server, start it in Docker, and open it from your browser over HTTPS. [Run Flywheel with Docker](docker.md) explains each option used here.

## Before you start

You need:

- A Linux server with Docker and git.
- A DNS name for the server. This tutorial uses `flywheel.example.com`.
- An HTTPS reverse proxy on the server, with a certificate for that name. Flywheel does not ship one. Step 6 lists what Flywheel needs from it.
- An API key from Anthropic, OpenAI or Gemini for the memory model, or an Ollama server.
- A Claude or ChatGPT subscription, or an Anthropic or OpenAI API key, for the coding agent.
- Several GB of free disk space.

## 1. Get the source

Clone the repository. Step 3 uses its seccomp profile:

```sh
git clone https://github.com/hindsightai/flywheel.git flywheel
cd flywheel
```

## 2. Pull the image

```sh
docker pull ghcr.io/hindsightai/flywheel:0.1.1-next.289
```

`0.1.1-next.289` is the newest version on December 16, 2026. The tag `latest` does not exist yet. See [Pull the image](docker.md#pull-the-image) for the tags.

## 3. Start the container

Run this from the root of the repository. Use your own DNS name in `FLYWHEEL_PUBLIC_URL`.

```sh
docker volume create hindsight-data
docker run -d --name flywheel --restart unless-stopped \
  -e FLYWHEEL_PUBLIC_URL=https://flywheel.example.com \
  -p 127.0.0.1:8080:8080 --shm-size=1g \
  --security-opt "seccomp=$(pwd)/docker/browser/seccomp.json" \
  -v hindsight-data:/data ghcr.io/hindsightai/flywheel:0.1.1-next.289
```

`docker ps` shows the container `flywheel` with the status `health: starting`.

The address must start with `https://`. The container reads it on the first start only.

## 4. Wait for the first start

The first start downloads the memory models. It can take up to 25 minutes. Check the status:

```sh
docker inspect -f '{{.State.Health.Status}}' flywheel
```

It prints `starting` until Flywheel is ready, then `healthy`.

Read the onboarding output:

```sh
docker exec flywheel cat /data/.flywheel/default/onboard.log
```

You see a line that starts with "Made an access token. Share this link:". The link is `https://flywheel.example.com/?token=` and the token. You also see "Embedded Hindsight has no model yet, so it learns nothing from runs." Step 5 fixes that.

## 5. Choose the memory model

```sh
docker exec -it flywheel flywheel configure --memory embedded
```

It asks "Which model should Embedded Hindsight use to learn from runs?". Choose Anthropic, OpenAI, Gemini or Ollama. For the first three, enter the API key, then accept the default model name or type another. For Ollama, enter its address and pick a model.

You see "The memory service stays Embedded Hindsight, on this computer at" and a port, then "Its model changed." With an API key, you also see that the key is saved as `HINDSIGHT_API_LLM_API_KEY`.

The command then says to restart Flywheel. Restart the container:

```sh
docker restart flywheel
```

Wait until `docker inspect` prints `healthy` again. Later starts take less time than the first.

## 6. Point the reverse proxy at Flywheel

Set up your reverse proxy for `flywheel.example.com`. Flywheel needs these things from it:

- It serves `https://flywheel.example.com`, the same origin as `FLYWHEEL_PUBLIC_URL`.
- It forwards every path to `http://127.0.0.1:8080`.
- It passes the original `Host` header. Flywheel builds its redirect address from that header.
- It forwards WebSocket connections. The live view of an agent's browser uses them.
- It passes server-sent events through as they arrive. The web app gets live updates this way.

Open `https://flywheel.example.com` in your browser. You see the page "Open your team's Flywheel" with the field "Code from your link". The proxy reaches Flywheel, and Flywheel asks for the access token.

## 7. Open Flywheel with the access link

Print the link:

```sh
docker exec flywheel flywheel access-token
```

You see "This instance asks for an access token. Share this link:" and the link from step 4.

Open the link in your browser. The web app opens. A banner at the top says "No agent can run yet".

Each person opens the link once in each browser. Anyone with the link can use Flywheel as you, so send it only to people you trust.

## 8. Sign in a coding agent

In the banner, click **Set up**. The dialog **Sign in to a harness** opens.

For Claude Code:

1. Select the Claude Code tile and click **Sign in**.
2. Click **Open the sign-in page** and sign in with your Claude account.
3. Paste the code that the sign-in page shows into **Code**, then click **Finish sign-in**.

You see "Signed in", and the banner goes away.

For Codex, run this on the server:

```sh
docker exec -it flywheel codex login --device-auth
```

It prints a code and an address. Open the address in any browser and enter the code. Then click **Check again** in the dialog.

To use an API key, click **Use an API key instead**, paste the key into **API key** and click **Save key**.

Flywheel now runs on your server, and agents can run.

## Next

Build your first team. Continue with [Your first team from the catalog](../get-started/first-team.md). To keep the server safe, read [Back up and restore](backup-restore.md). To install a newer version, see [Upgrade the image](docker.md#upgrade-the-image).
