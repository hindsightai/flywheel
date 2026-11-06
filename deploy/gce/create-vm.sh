#!/usr/bin/env bash
# Creates one VM for Hindsight OS, on a network of its own. Only MY_IP reaches ports 22 and 443. Port 80 is open to
# everyone for the certificate check, and Caddy only redirects there.
#
#   PROJECT=hindsight-os-dev MY_IP=203.0.113.7 deploy/gce/create-vm.sh
#
# A project's default network usually allows ssh from anywhere, so this script does not use it. The script stops at
# the first thing that already exists. The VM costs money from the moment this runs.
set -euo pipefail

: "${PROJECT:?set PROJECT}"
: "${MY_IP:?set MY_IP to the one IPv4 address that may reach this VM}"
ZONE="${ZONE:-us-central1-a}"
NAME="${NAME:-hindsight-os}"
MACHINE_TYPE="${MACHINE_TYPE:-e2-standard-8}"
DISK_GB="${DISK_GB:-200}"
REGION="${ZONE%-*}"

gcloud services enable compute.googleapis.com --project "$PROJECT"

gcloud compute networks create "$NAME-net" --project "$PROJECT" --subnet-mode auto
gcloud compute firewall-rules create "$NAME-allow-me" --project "$PROJECT" --network "$NAME-net" \
  --allow tcp:22,tcp:443 --source-ranges "$MY_IP/32" --target-tags "$NAME"

gcloud compute firewall-rules create "$NAME-allow-acme" --project "$PROJECT" --network "$NAME-net" \
  --allow tcp:80 --source-ranges 0.0.0.0/0 --target-tags "$NAME"

gcloud compute addresses create "$NAME-ip" --project "$PROJECT" --region "$REGION"
IP="$(gcloud compute addresses describe "$NAME-ip" --project "$PROJECT" --region "$REGION" --format='value(address)')"

gcloud compute resource-policies create snapshot-schedule "$NAME-daily" --project "$PROJECT" --region "$REGION" \
  --daily-schedule --start-time 08:00 --max-retention-days 7

gcloud compute instances create "$NAME" --project "$PROJECT" --zone "$ZONE" \
  --machine-type "$MACHINE_TYPE" \
  --boot-disk-size "${DISK_GB}GB" --boot-disk-type pd-balanced \
  --image-family ubuntu-2404-lts-amd64 --image-project ubuntu-os-cloud \
  --network "$NAME-net" --address "$IP" --tags "$NAME"
gcloud compute disks add-resource-policies "$NAME" --project "$PROJECT" --zone "$ZONE" --resource-policies "$NAME-daily"

echo
echo "VM: $NAME at $IP"
echo "At your DNS provider, add an A record that points your host name at $IP."
echo "deploy/gce/README.md has the next steps."
