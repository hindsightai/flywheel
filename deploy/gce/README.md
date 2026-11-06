# One VM behind a firewall

This runs the open-source install on a GCE VM. A GCP firewall rule allows one IP address. Caddy serves TLS and proxies to
the two servers on loopback. Hindsight OS has no sign-in check here, so **the firewall is the only control. Do not open
it wider.**

## 1. Create the VM

```bash
PROJECT=hindsight-os-dev MY_IP=<your IPv4 address> deploy/gce/create-vm.sh
```

The script creates its own network, because a project's default network allows ssh from anywhere. It prints the VM's IP
address. Add a DNS A record that points your host name at it.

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

The firewall blocks Let's Encrypt's HTTP check, so Caddy uses DNS validation. Build it with your DNS provider's module.
`<provider>` is a module name from <https://github.com/caddy-dns>.

```bash
sudo apt-get install -y golang-go
go install github.com/caddyserver/xcaddy/cmd/xcaddy@latest
~/go/bin/xcaddy build --with github.com/caddy-dns/<provider>
sudo mv caddy /usr/local/bin/caddy
sudo setcap cap_net_bind_service=+ep /usr/local/bin/caddy
sudo mkdir -p /etc/caddy && sudo cp Caddyfile /etc/caddy/Caddyfile
```

Copy `deploy/gce/Caddyfile` to the VM first. Then create `/etc/caddy/env`, with mode 0600, and add your values yourself:

```
HOS_HOST=<your host name>
HOS_DNS_PROVIDER=<provider>
HOS_DNS_TOKEN=<an API token for your DNS provider>
```

Create `/etc/systemd/system/caddy.service`, so Caddy returns after a reboot:

```ini
[Unit]
Description=Caddy
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=/etc/caddy/env
ExecStart=/usr/local/bin/caddy run --config /etc/caddy/Caddyfile
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now caddy
```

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

Until Hindsight Cloud's browser service exists, the VM runs the browser image next to the install. In a checkout of this
repository on the VM:

```bash
scripts/build-browser-image.sh full
TOKEN="$(openssl rand -hex 32)"
HOS_BROWSER_IMAGE=hindsight-browser:full-dev HOS_BROWSER_MODE=full HOS_BROWSER_RELAY_TOKEN="$TOKEN" \
  docker compose -f docker/compose.yaml --profile browser up -d browser
```

Add these to `~/.hindsight-os/default/.env`, then run `systemctl --user restart hindsight-os-default`:

```
HOS_BROWSER_RELAY_URL=http://127.0.0.1:9222
HOS_BROWSER_RELAY_TOKEN=<the same token>
```

## What the firewall blocks

Nothing in use today. OAuth callbacks work, because your own browser makes them. A chat channel, a plugin webhook, a
routine webhook or the public MCP address accepts calls only from your IP.
