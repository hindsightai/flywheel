---
title: Deploy on Kubernetes
description: Follow this when you want to run the Flywheel control plane in a Kubernetes cluster with the Helm chart in the repository.
---

This page deploys Flywheel with two Helm charts in the repository:

- [`deploy/kubernetes/control-plane`](https://github.com/hindsightai/flywheel/blob/develop/deploy/kubernetes/control-plane) runs Flywheel.
- [`deploy/kubernetes/dependencies`](https://github.com/hindsightai/flywheel/blob/develop/deploy/kubernetes/dependencies) runs PostgreSQL and Hindsight, one replica each. Skip it when you have your own.

The default identity is one trusted person, the same as on a single host.

## Prerequisites

- A Kubernetes cluster, `kubectl` and Helm 3.
- A checkout of the Flywheel repository. You run `helm` from its root.
- PostgreSQL and Hindsight. Install them with the dependencies chart, or use your own. CI tests against PostgreSQL 16.
- A PersistentVolumeClaim. One node can use ReadWriteOnce. Workers on several nodes need ReadWriteMany.

## What the chart creates

Each name starts with the Helm release name, `flywheel` in these examples.

| Object | Kind | What it runs |
| --- | --- | --- |
| `flywheel-migrate` | Job, Helm `pre-install` and `pre-upgrade` hook | Database migrations and first-start setup |
| `flywheel-api` | Deployment, 2 replicas, Service on port 4800 | The API |
| `flywheel-scheduler` | Deployment, 1 replica | The scheduler. One replica holds a PostgreSQL advisory lock. |
| `flywheel-worker` | Deployment, 2 replicas | Agent runs. Each worker runs one agent at a time. |
| `flywheel-web` | Deployment, 1 replica, Service on port 3200 | The web app |
| `flywheel-gateway` | Deployment, ConfigMap, ClusterIP Service on port 8080 | Caddy. It sends `/api/*`, `/.well-known/*`, `/setup`, `/setup.md`, `/mcp*` and `/healthz` to the API and everything else to the web app. |

The migrate, API, scheduler and worker pods mount the claim at `/instance`. Workers keep task files in `/instance/workspaces`. They keep Claude Code and Codex session data in `/instance/harness-state/<organization id>/<agent id>/<task id>`. The web pods do not mount the claim.

## 1. Choose the image

Use the published `runtime` image, `ghcr.io/hindsightai/flywheel:<version>-runtime`. It is built for `amd64` and `arm64`. It includes Claude Code and Codex. It does not include Hindsight. On December 16, 2026, the newest version is `0.1.1-next.289`, and the tag `latest` does not exist yet. See [Pull the image](docker.md#pull-the-image) for the tags.

The chart's default image is `ghcr.io/hindsightai/flywheel:next-runtime`, with `pullPolicy: Always`. On December 16, 2026, the tag `next-runtime` does not exist yet, so set `image`. Deploy by digest, so every pod runs the same build:

```sh
docker buildx imagetools inspect ghcr.io/hindsightai/flywheel:0.1.1-next.289-runtime
```

To build the image yourself, run `scripts/build-app-image.sh --target runtime -t registry.example.com/flywheel:<version>` from the repository root. Push it to a registry that every node can pull from.

### Schedule on tainted nodes

Both charts take `nodeSelector` and `tolerations`. GKE puts the taint `kubernetes.io/arch=arm64:NoSchedule` on Arm nodes. To use an Arm node pool, save this as `arm.yaml` and pass `-f arm.yaml` to both `helm` commands:

```yaml
nodeSelector:
  kubernetes.io/arch: arm64
tolerations:
  - key: kubernetes.io/arch
    operator: Equal
    value: arm64
    effect: NoSchedule
```

## 2. Create the namespace, volume and secret

```sh
NAMESPACE=flywheel
kubectl create namespace "$NAMESPACE"
```

Create a PersistentVolumeClaim called `flywheel-instance` in the namespace. To use another name, set `instanceClaim`.

On GKE, the Filestore CSI driver gives a ReadWriteMany claim. Turn on the `GcpFilestoreCsiDriver` add-on and use the storage class `standard-rwx`. The smallest Filestore instance is 1 TiB:

```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata: {name: flywheel-instance}
spec:
  accessModes: [ReadWriteMany]
  storageClassName: standard-rwx
  resources: {requests: {storage: 1Ti}}
```

## 3. Install PostgreSQL and Hindsight

Skip this step if you use your own PostgreSQL and Hindsight. Go to [step 4](#4-create-the-runtime-secret).

Create the two Secrets that the dependencies chart reads. Use a separate random password for each PostgreSQL role:

```sh
kubectl -n "$NAMESPACE" create secret generic flywheel-postgres \
  --from-literal=POSTGRES_PASSWORD="$(openssl rand -hex 24)" \
  --from-literal=FLYWHEEL_DB_PASSWORD="$(openssl rand -hex 24)"
kubectl -n "$NAMESPACE" create secret generic flywheel-memory \
  --from-literal=HINDSIGHT_API_LLM_PROVIDER=openai \
  --from-literal=HINDSIGHT_API_LLM_API_KEY="$OPENAI_API_KEY"
```

`flywheel-memory` holds the `HINDSIGHT_API_*` settings of the Hindsight image. Without `HINDSIGHT_API_LLM_MODEL`, Hindsight uses its default model for the provider. See [Models](https://hindsight.ai/oss/developer/models#llm).

Install the chart and wait until it is Ready:

```sh
helm upgrade --install flywheel-data deploy/kubernetes/dependencies -n "$NAMESPACE" \
  --wait --timeout 25m
```

| Value | Default | Meaning |
| --- | --- | --- |
| `postgres.enabled`, `hindsight.enabled` | `true` | `false` skips that service |
| `postgres.image` | `postgres:16-bookworm` | |
| `hindsight.image` | `ghcr.io/vectorize-io/hindsight:1.2.0` | |
| `postgres.storageSize`, `hindsight.storageSize` | `20Gi` | Each service has its own volume |
| `postgres.storageClassName`, `hindsight.storageClassName` | the default class | |
| `controlPlaneRelease` | `flywheel` | The Flywheel release name. The chart's network policies let only that release's pods connect. |

With the release name `flywheel-data`, the addresses are:

- PostgreSQL: `postgresql://flywheel:<FLYWHEEL_DB_PASSWORD>@flywheel-data-postgres:5432/flywheel`. URL-encode the password.
- Hindsight: `http://flywheel-data-hindsight:8888`.

The first start creates the `flywheel` database, owned by the `flywheel` role. To change a password later, change the role in PostgreSQL and then the Secrets.

## 4. Create the runtime secret

Create a Secret called `flywheel-runtime`. To use another name, set `secretName`.

```sh
kubectl -n "$NAMESPACE" create secret generic flywheel-runtime \
  --from-literal=FLYWHEEL_DATABASE_URL='postgresql://user:password@db.example.com:5432/flywheel' \
  --from-literal=FLYWHEEL_SECRETS_KEY="$(openssl rand -hex 32)" \
  --from-literal=FLYWHEEL_ACCESS_TOKEN="$(openssl rand -hex 32)"
```

| Key | Required | Rule |
| --- | --- | --- |
| `FLYWHEEL_DATABASE_URL` | Yes | A PostgreSQL URL |
| `FLYWHEEL_SECRETS_KEY` | Yes | 32 bytes as 64 hex characters. It encrypts the organization's stored secrets. |
| `FLYWHEEL_ACCESS_TOKEN` | Yes | At least 32 characters. A browser needs it to open Flywheel. |
| `FLYWHEEL_HINDSIGHT_API_KEY` | When your Hindsight needs a key | The Hindsight or Hindsight Cloud API key |

The migrate, API, scheduler and worker pods load every key in the Secret as an environment variable. The web pods get only `FLYWHEEL_ACCESS_TOKEN`. Do not give an agent access to this Secret or to the volume.

Keep a copy of `FLYWHEEL_SECRETS_KEY`. Every upgrade needs the same value.

### Database connections

Use a direct connection or a pooler in session mode. The scheduler holds an advisory lock, and the server uses `LISTEN`.

Each server process opens a pool of 10 connections plus its listeners. Each API pod opens 3 more. Size the PostgreSQL connection limit for the old and new pods together, because both run during an upgrade.

## 5. Choose the Hindsight address

Set the Helm value `memoryUrl` to an address the pods can reach. The chart passes it to the server as `FLYWHEEL_HINDSIGHT_URL`. A `FLYWHEEL_HINDSIGHT_URL` key in the Secret has no effect, because the chart value wins.

| Hindsight | `memoryUrl` | Secret |
| --- | --- | --- |
| The dependencies chart | `http://flywheel-data-hindsight:8888` | Nothing |
| Another Hindsight in the cluster | Its Service address. The chart default is `http://hindsight:8888`. | Add `FLYWHEEL_HINDSIGHT_API_KEY` if it needs a key. |
| A Hindsight outside the cluster | Its address | Add `FLYWHEEL_HINDSIGHT_API_KEY` if it needs a key. |
| Hindsight Cloud | `https://api.hindsight.vectorize.io` | Add `FLYWHEEL_HINDSIGHT_API_KEY`. |

The API, scheduler and worker pods are Ready only when `/api/v1/health` reports `ok`. That needs both PostgreSQL and Hindsight to answer. Start Hindsight before you install. See [Use an existing Hindsight server or Hindsight Cloud](./existing-hindsight.md).

## 6. Install Flywheel

```sh
helm upgrade --install flywheel deploy/kubernetes/control-plane -n "$NAMESPACE" \
  --set-string image=ghcr.io/hindsightai/flywheel@sha256:<digest> \
  --set-string memoryUrl=http://flywheel-data-hindsight:8888 \
  --set-string publicUrl=http://localhost:3200 \
  --wait --timeout 12m
```

Helm runs the migrate Job first. The Job has 600 seconds and one retry. The other pods start after it succeeds. An API, scheduler or worker pod exits when the database has pending migrations.

## 7. Open Flywheel

Forward the gateway port:

```sh
kubectl -n "$NAMESPACE" port-forward svc/flywheel-gateway 3200:8080
```

Open `http://localhost:3200/?token=<FLYWHEEL_ACCESS_TOKEN>`. The web app sets a cookie and removes the token from the address. A browser without the cookie sees the "Open your team's Flywheel" page, which asks for the code from the link.

### Use an ingress

The gateway Service is ClusterIP. The chart can make an Ingress for it. You need an ingress controller, a DNS name and a TLS Secret for that name. Add these values to the install command:

```yaml
publicUrl: https://flywheel.example.com
ingress:
  enabled: true
  className: nginx
  tlsSecret: flywheel-tls
```

The Ingress takes its host from `publicUrl` and sends every path to the gateway. Configure the controller for WebSocket upgrades, long-lived streams and your upload size with `ingress.annotations`.

## 8. Sign in the harnesses

On a worker, each Claude Code or Codex run gets its own `CLAUDE_CONFIG_DIR` or `CODEX_HOME` under `/instance/harness-state`. Give the harnesses their credentials as organization secrets. Flywheel loads `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` from the vault into every run. See [Store and use secrets](../how-to/secrets.md#model-provider-keys-in-the-runs-environment) and [Agent harnesses](../concepts/harnesses.md).

- **Claude Code:** an organization secret `ANTHROPIC_API_KEY` works when the agent's harness setting **Use ANTHROPIC_API_KEY from the server's environment** is on. For one key for every organization, add `FLYWHEEL_CLAUDE_API_KEY` to the runtime Secret.
- **Codex:** an organization secret `OPENAI_API_KEY` works. Flywheel passes it to Codex as `CODEX_API_KEY`. For one key for every organization, add `CODEX_API_KEY` to the runtime Secret.

## 9. Check health

```sh
kubectl -n "$NAMESPACE" get pods
kubectl -n "$NAMESPACE" logs job/flywheel-migrate
kubectl -n "$NAMESPACE" exec deploy/flywheel-api -- \
  node -e "fetch('http://127.0.0.1:4800/api/v1/health').then(r=>r.json()).then(console.log)"
```

The migrate Job logs "Database migration and bootstrap completed". Helm deletes the Job after it succeeds, so read the log while it runs.

In the health report, `status` is `ok` when PostgreSQL and Hindsight answer, else `degraded`. The `hindsight` entry shows the URL the server uses.

## Chart values

| Value | Default | Meaning |
| --- | --- | --- |
| `image` | `ghcr.io/hindsightai/flywheel:next-runtime` | The Flywheel image. Set a digest. |
| `pullPolicy` | `Always` | Image pull policy |
| `replicas.api` | `2` | API pods |
| `replicas.scheduler` | `1` | Scheduler pods |
| `replicas.worker` | `2` | Worker pods. Add workers for more runs at once. |
| `replicas.web` | `1` | Web pods |
| `spreadWorkersAcrossNodes` | `false` | `true` puts workers on different nodes, also after a rolling restart. It needs a ReadWriteMany claim and Kubernetes 1.27 or later. |
| `resources` | requests `100m` CPU and `160Mi`, limit `768Mi` | Resources of every Flywheel pod |
| `gatewayImage` | `caddy:2.10.2-alpine` | The gateway image |
| `nodeSelector` | `{}` | Node selector for every pod |
| `tolerations` | `[]` | Tolerations for every pod, including the migrate Job |
| `ingress.enabled`, `ingress.className`, `ingress.tlsSecret`, `ingress.annotations` | off | See [Use an ingress](#use-an-ingress). |
| `extraCA.configMapName`, `extraCA.secretName`, `extraCA.key` | empty, empty, `ca.crt` | A PEM CA bundle to trust. The chart mounts it and sets `NODE_EXTRA_CA_CERTS` for the API, scheduler, worker and migrate Job. `kube-root-ca.crt` trusts this cluster's API. |
| `browser.enabled` | `false` | A shared browser pod with its own profile volume. See the chart's README. |

## Upgrade

1. Back up the database and the volume together. See [Back up and restore](./backup-restore.md).
2. Get the digest of the new version's `runtime` image.
3. Run the install command from step 6 with the new image. Keep the same Secret.

The migrate Job runs before the new pods start. A rollback to an older image does not undo a migration. To go back, restore the backup.

The migrate Job stops when the database has a running run with no worker lease. To move an instance from a single host to Kubernetes, stop the single-host instance first.

## What was tested

On December 16, 2026, the control-plane chart ran on kind and on GKE 1.36.6, with Filestore `standard-rwx` and workers on two nodes. That test used an earlier chart. `tolerations`, `ingress`, `extraCA`, the dependencies chart and `browser.enabled` came later and are not tested by these docs yet.
