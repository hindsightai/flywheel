#!/usr/bin/env bash
# Points the firewall rule at this computer's current IPv4 address. Run it when your home IP changes.
#
#   PROJECT=hindsight-os-dev deploy/gce/allow-my-ip.sh
set -euo pipefail

: "${PROJECT:?set PROJECT}"
NAME="${NAME:-hindsight-os}"

# -4: the rule holds one IPv4 address, and an IPv6 answer would not fit it.
MY_IP="$(curl -4 -fsS https://ifconfig.me)"
gcloud compute firewall-rules update "$NAME-allow-me" --project "$PROJECT" --source-ranges "$MY_IP/32"
echo "$NAME-allow-me now allows $MY_IP"
