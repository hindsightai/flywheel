# One VM behind a firewall

This runs the open-source install on a GCE VM. A GCP firewall rule allows one IP address. Caddy serves TLS and proxies to
the two servers on loopback. Hindsight OS has no sign-in check here, so **the firewall is the only control. Do not open
it wider.**

## 1. Create the VM

```bash
PROJECT=hindsight-os-dev MY_IP=<your IPv4 address> HOST=<your host name> deploy/gce/create-vm.sh
```

The script creates its own network, because a project's default network allows ssh from anywhere. It also creates a Cloud
DNS zone for this one host. It prints four name servers and one IAM command. At your DNS provider, add NS records for the
host that point at the name servers. Then run the IAM command, which gives the VM's service account its DNS role.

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

The firewall blocks Let's Encrypt's HTTP check, so Caddy proves the name through Cloud DNS, with the VM's service account.
No token sits on the disk. Build Caddy with the module:

```bash
sudo apt-get install -y golang-go
go install github.com/caddyserver/xcaddy/cmd/xcaddy@latest
~/go/bin/xcaddy build --with github.com/caddy-dns/googleclouddns
sudo mv caddy /usr/local/bin/caddy
sudo setcap cap_net_bind_service=+ep /usr/local/bin/caddy
sudo mkdir -p /etc/caddy && sudo cp Caddyfile /etc/caddy/Caddyfile
```

Copy `deploy/gce/Caddyfile` to the VM first. Then create `/etc/caddy/env`:

```
HOS_HOST=<your host name>
GCP_PROJECT=hindsight-os-dev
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
