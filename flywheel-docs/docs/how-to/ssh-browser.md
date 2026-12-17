---
title: Open browsers on another machine over SSH
description: Follow this when you want the browser a person opens in Flywheel to run on another machine instead of the Flywheel host.
---

An SSH environment lets Flywheel start Chromium on another machine. Flywheel connects with `ssh`, starts a headless Chromium there, and forwards its DevTools port back to the Flywheel server. The live view and the controls work as they do for a local browser.

This page was tested on December 16, 2026, on kind and on GKE 1.36.6. Flywheel ran in Kubernetes and the remote machine was a Debian 12 container with Chromium. A person opened a browser, and Flywheel loaded `https://example.com/` on the remote machine.

## Limits

- **The Flywheel host needs an `ssh` client.** A native install on macOS or Linux has one, and so does the published image. Without it the probe fails with `spawn ssh ENOENT`.
- **A browser runs in the same environment as its agent.** Claude Code and Codex agents run only in the Local environment, so their browsers stay on the Flywheel host. An SSH browser is for a browser that a person opens, for example to sign in to a site and save the login.
- **Claude Code and Codex agents stay on Local.** When the default environment is SSH, an agent without its own environment that cannot run over SSH uses Local.

## Prerequisites

On the remote machine:

- `sshd` with public-key login and TCP forwarding allowed.
- A user for Flywheel, with your public key in its `authorized_keys`.
- Chromium or Google Chrome on that user's `PATH`. Flywheel tries `google-chrome`, `google-chrome-stable`, `chromium`, `chromium-browser` and `chrome`, in that order. To use another path, set `FLYWHEEL_CHROMIUM_PATH` in the environment's variables.

## 1. Store the private key

Store the private key as an organization secret. See [Store and use secrets](./secrets.md). Flywheel writes it to a file with mode 0600 for each connection and deletes the file when the connection ends.

## 2. Create the SSH environment

Create an environment with driver `ssh`:

```json
{
  "name": "Browser host",
  "driver": "ssh",
  "config": {
    "host": "browser-host.example.com",
    "user": "flywheel",
    "port": 22,
    "privateKey": {"secretKey": "BROWSER_HOST_SSH_KEY"},
    "remoteCwd": "/home/flywheel"
  }
}
```

Send it with `POST /api/v1/companies/{organizationId}/environments`.

`remoteCwd` is optional. Without it, commands start in the SSH user's home directory.

Flywheel connects with `StrictHostKeyChecking=accept-new`. It trusts the host key the first time and refuses a changed key later.

## 3. Probe it

Send `POST .../environments/{id}/probe`. A working environment answers `"ok": true`. In the test the probe took 130 ms.

## 4. Make it the default environment

Send `PATCH .../environments/{id}` with `{"isDefault": true}`. The browser runs in the default environment.

## 5. Open a browser

Open **Browsers** and choose **Open a browser**. The first browser connects **Flywheel Browser** for the organization. That needs permission to configure connections.

Open a browser as a person, for example to sign in to a site for a saved login. The test used `POST /api/v1/companies/{organizationId}/browsers` with a URL. Flywheel starts Chromium on the remote machine as the SSH user. Profiles for saved logins are kept under `~/.flywheel/browsers/profiles` on that machine.

When the SSH connection ends, the remote Chromium stops with it.
