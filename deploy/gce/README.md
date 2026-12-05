# One VM behind a firewall

This runs the open-source install on a GCE VM. A GCP firewall rule allows one IP address on ports 22 and 443. Port 80 is open
to everyone, because Let's Encrypt checks the name there. Caddy answers that check and redirects everything else, so no app
sits behind port 80. Caddy serves TLS and proxies to the two servers on loopback. Hindsight OS has no sign-in check here, so **the firewall is the only control. Do not open
it wider.**

## 1. Create the VM

```bash
PROJECT=hindsight-os-dev MY_IP=<your IPv4 address> deploy/gce/create-vm.sh
```

The script creates its own network, because a project's default network allows ssh from anywhere. It prints the VM's IP
address. At your DNS provider, add an A record that points your host name at it.

When your home IP changes: `PROJECT=hindsight-os-dev deploy/gce/allow-my-ip.sh`.

## 2. Prepare the VM

```bash
gcloud compute ssh hindsight-os --project hindsight-os-dev --zone us-central1-a
```

On the VM:

```bash
# Node 22.19 or later, in your home directory, so npm install -g needs no sudo.
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
source ~/.nvm/nvm.sh && nvm install 22

# Docker, for the browser.
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2
sudo usermod -aG docker "$USER"

# Without this, the background service stops when you log out and does not return after a reboot.
sudo loginctl enable-linger "$USER"
```

Log out and in again, so the docker group applies.

## 3. Start Caddy

Copy `deploy/gce/Caddyfile` to the VM first. Then:

```bash
sudo apt-get install -y caddy
sudo cp Caddyfile /etc/caddy/Caddyfile
echo 'HOS_HOST=<your host name>' | sudo tee /etc/default/caddy
sudo mkdir -p /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironmentFile=/etc/default/caddy\n' | sudo tee /etc/systemd/system/caddy.service.d/env.conf
sudo systemctl daemon-reload && sudo systemctl enable --now caddy && sudo systemctl restart caddy
```

The package's service does not read `/etc/default/caddy`, so the drop-in file adds it. Caddy returns after a reboot, and gets
and renews the certificate.

## 4. Install Hindsight OS

Add this to `~/.npmrc`, with a GitHub token that can read packages:

```
@vectorize-io:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=<your token>
```

```bash
npx @vectorize-io/hindsight-os onboard --public-url https://<your host name> --no-browser
echo 'export PATH="$HOME/.hindsight-os/bin:$PATH"' >> ~/.bashrc
```

`onboard` asks which harnesses to set up. Sign-in prints an address to open on your own computer.

Caddy expects the API on port 4800 and the web app on port 3200. `onboard` moves to the next free port if one is taken.
Check `~/.hindsight-os/default/config.json` if the page does not answer.

## 5. The browser

Until Hindsight Cloud's browser service exists, the VM runs the browser image next to the install. Each release publishes
the image on GHCR. Log in to GHCR once. `docker login` asks for a password: give it the same token as `~/.npmrc`.

A VM that ran the browser with `docker compose` must remove that container first, because it holds port 9222. The
new browser does not get its sign-ins. Sign in to each site again.

```bash
docker rm -f hindsight-os-browser   # only on a VM that ran the browser with docker compose
docker login ghcr.io -u <your GitHub user name>
hindsight-os browser start
hindsight-os service restart
```

`browser start` downloads the image of the installed version and starts it on `127.0.0.1:9222`. It writes
`HOS_BROWSER_RELAY_URL` and `HOS_BROWSER_RELAY_TOKEN` to `~/.hindsight-os/default/.env`. The restart makes the server
read them. The container starts again after a reboot.

`hindsight-os update` moves the browser to the new version's image. It downloads the image before it stops anything.

## 6. The memory service

`onboard` asks where memory is kept. To change it later, run `configure`. It edits
`~/.hindsight-os/default/config.json` and `~/.hindsight-os/default/.env` for you. To move to Hindsight Cloud, get an API
key at https://ui.hindsight.vectorize.io, then:

```bash
read -rs HOS_HINDSIGHT_API_KEY && export HOS_HINDSIGHT_API_KEY
hindsight-os configure --memory cloud
unset HOS_HINDSIGHT_API_KEY
hindsight-os service restart
```

`read -rs` keeps the key out of your shell history. `hindsight-os configure` with no flags asks the same question as
`onboard`. `--memory embedded` moves memory back to this computer.

Embedded Hindsight needs a model to learn from runs. `onboard` and `configure` ask for the provider (Anthropic, OpenAI,
Gemini or Ollama), its API key or address, and the model. They check the answer with the provider before they save it.
The Claude Code or Codex sign-in is for the agents. It is not the model of Embedded Hindsight. Without a terminal:

```bash
read -rs HINDSIGHT_API_LLM_API_KEY && export HINDSIGHT_API_LLM_API_KEY
hindsight-os configure --memory embedded --memory-llm-provider anthropic
unset HINDSIGHT_API_LLM_API_KEY
hindsight-os service restart
```

`--memory-llm-model` sets the model. Each provider except Ollama has a default. For Ollama, give
`--memory-llm-provider ollama --memory-llm-model <model>` and, when Ollama runs on another computer,
`--memory-llm-base-url <address>`. `configure` saves the key as `HINDSIGHT_API_LLM_API_KEY` in
`~/.hindsight-os/default/.env`. Only the memory service reads that variable. `--memory external --memory-url <url>` uses a Hindsight
you run on another server. `configure` checks that Hindsight Cloud or your Hindsight answers before it writes anything.
Memory that the old memory service keeps stays there. Hindsight OS does not copy it to the new one.

## What the firewall blocks

Nothing in use today, on port 443. OAuth callbacks work, because your own browser makes them. A chat channel, a plugin webhook, a
routine webhook or the public MCP address accepts calls only from your IP.
