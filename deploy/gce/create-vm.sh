#!/usr/bin/env bash
# Creates one VM for Hindsight OS, on a network of its own. Only MY_IP reaches it, on ports 22 and 443.
#
#   PROJECT=hindsight-os-dev MY_IP=203.0.113.7 HOST=hos.example.com deploy/gce/create-vm.sh
#
# A project's default network usually allows ssh from anywhere, so this script does not use it. The script stops at
# the first thing that already exists. The VM costs money from the moment this runs.
set -euo pipefail

: "${PROJECT:?set PROJECT}"
: "${MY_IP:?set MY_IP to the one IPv4 address that may reach this VM}"
: "${HOST:?set HOST to the host name people will use}"
ZONE="${ZONE:-us-central1-a}"
NAME="${NAME:-hindsight-os}"
MACHINE_TYPE="${MACHINE_TYPE:-e2-standard-8}"
DISK_GB="${DISK_GB:-200}"
REGION="${ZONE%-*}"

gcloud services enable compute.googleapis.com dns.googleapis.com iam.googleapis.com --project "$PROJECT"

gcloud compute networks create "$NAME-net" --project "$PROJECT" --subnet-mode auto
gcloud compute firewall-rules create "$NAME-allow-me" --project "$PROJECT" --network "$NAME-net" \
  --allow tcp:22,tcp:443 --source-ranges "$MY_IP/32" --target-tags "$NAME"

gcloud compute addresses create "$NAME-ip" --project "$PROJECT" --region "$REGION"
IP="$(gcloud compute addresses describe "$NAME-ip" --project "$PROJECT" --region "$REGION" --format='value(address)')"

gcloud compute resource-policies create snapshot-schedule "$NAME-daily" --project "$PROJECT" --region "$REGION" \
  --daily-schedule --start-time 08:00 --max-retention-days 7

# A DNS zone for this one host. The firewall blocks Let's Encrypt's HTTP check, so Caddy proves the name through DNS, with
# the VM's own service account. No token sits on the disk. The owner grants this account its DNS role: see the last lines.
ZONE_NAME="$NAME-zone"
gcloud dns managed-zones create "$ZONE_NAME" --project "$PROJECT" --dns-name "$HOST." --description "Hindsight OS VM"
gcloud dns record-sets create "$HOST." --project "$PROJECT" --zone "$ZONE_NAME" --type A --ttl 300 --rrdatas "$IP"

SERVICE_ACCOUNT="$NAME-vm@$PROJECT.iam.gserviceaccount.com"
gcloud iam service-accounts create "$NAME-vm" --project "$PROJECT" --display-name "Hindsight OS VM"

# A new service account takes a moment to reach Compute Engine, so this call retries.
for attempt in 1 2 3 4 5 6; do
  gcloud compute instances create "$NAME" --project "$PROJECT" --zone "$ZONE" \
    --machine-type "$MACHINE_TYPE" \
    --boot-disk-size "${DISK_GB}GB" --boot-disk-type pd-balanced \
    --image-family ubuntu-2404-lts-amd64 --image-project ubuntu-os-cloud \
    --network "$NAME-net" --address "$IP" --tags "$NAME" \
    --service-account "$SERVICE_ACCOUNT" --scopes https://www.googleapis.com/auth/ndev.clouddns.readwrite && break
  [ "$attempt" = 6 ] && exit 1
  sleep 15
done
gcloud compute disks add-resource-policies "$NAME" --project "$PROJECT" --zone "$ZONE" --resource-policies "$NAME-daily"

echo
echo "VM: $NAME at $IP"
echo "At your DNS provider, add NS records for $HOST that point at:"
gcloud dns managed-zones describe "$ZONE_NAME" --project "$PROJECT" --format='value(nameServers)' | tr ';' '\n'
echo
echo "Then give the VM its DNS role yourself:"
echo "  gcloud projects add-iam-policy-binding $PROJECT --member serviceAccount:$SERVICE_ACCOUNT --role roles/dns.admin --condition None"
echo
echo "deploy/gce/README.md has the next steps."
