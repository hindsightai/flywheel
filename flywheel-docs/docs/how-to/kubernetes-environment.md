---
title: Run Command agents in a Kubernetes namespace
description: Follow this when you want an agent's commands to run as Kubernetes Jobs instead of on the Flywheel host.
---

A Kubernetes environment runs each command of an agent as one `batch/v1` Job in a namespace you choose. Flywheel reads the Job's log as the command's output, then deletes the Job. Nothing is installed in your cluster.

Only the **Command** harness can run in a Kubernetes environment. Claude Code, Codex and Webhook run only on the Flywheel host. See [Agent harnesses](../concepts/harnesses.md).

This page was tested on December 16, 2026, on a local kind cluster and on GKE 1.36.6. In both tests, the Helm chart deployed Flywheel into the same cluster that ran the Jobs.

## Prerequisites

- A cluster that the Flywheel server can reach over `https`.
- A namespace for agent Jobs. Flywheel does not create it. Use a namespace that holds only these Jobs.
- `kubectl` access to create a Service Account and a Role in that namespace.
- An image for the Jobs. It must work as uid 1000 with a read-only root filesystem, and it needs `sh` and `mkdir` on its `PATH`. The default is `node:24`. `busybox` also works.

## 1. Create the Service Account and Role

Replace `agent-jobs` with your namespace:

```yaml
apiVersion: v1
kind: ServiceAccount
metadata: {name: flywheel, namespace: agent-jobs}
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata: {name: flywheel, namespace: agent-jobs}
rules:
  - {apiGroups: ["batch"], resources: ["jobs"], verbs: ["create", "get", "delete"]}
  - {apiGroups: [""], resources: ["pods"], verbs: ["get", "list"]}
  - {apiGroups: [""], resources: ["pods/log"], verbs: ["get"]}
  - {apiGroups: [""], resources: ["secrets"], verbs: ["create", "delete"]}
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata: {name: flywheel, namespace: agent-jobs}
roleRef: {apiGroup: rbac.authorization.k8s.io, kind: Role, name: flywheel}
subjects: [{kind: ServiceAccount, name: flywheel, namespace: agent-jobs}]
```

Flywheel keeps each command's script in a short-lived Secret, so the Role needs `secrets: create, delete`. The Role can delete any Secret in the namespace. That is why the namespace must hold nothing else.

## 2. Get a token and the API server address

```sh
kubectl create token flywheel --namespace agent-jobs --duration=8760h
kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}'
```

The address must start with `https://`. Flywheel refuses an `http://` address. When Flywheel runs in the same cluster, use `https://kubernetes.default.svc`.

## 3. Let the Flywheel server trust the cluster's certificate

Most clusters, including GKE and kind, use their own certificate authority. Set `NODE_EXTRA_CA_CERTS` in the Flywheel server's environment to a file that holds that CA. On a single host, add it to the instance's `.env` and restart Flywheel.

With the Helm chart, set `extraCA`. When the Jobs run in the same cluster as Flywheel, use the ConfigMap that Kubernetes puts in every namespace:

```sh
helm upgrade --install flywheel deploy/kubernetes/control-plane -n "$NAMESPACE" --reuse-values \
  --set extraCA.configMapName=kube-root-ca.crt
```

For another cluster, put its CA in a ConfigMap or Secret in the Flywheel namespace, under the key `ca.crt`, and set `extraCA.configMapName` or `extraCA.secretName`. See [Chart values](../self-hosting/kubernetes.md#chart-values). The test on December 16 used an earlier chart without `extraCA`, and put the CA file on the instance volume instead.

## 4. Store the token

Flywheel refuses a token typed into the environment's configuration. Store it as an organization secret first. See [Store and use secrets](./secrets.md). The test used the key `K8S_API_TOKEN`.

## 5. Create the environment

Create an environment with driver `sandbox` and provider `kubernetes`. Through the API:

```json
{
  "name": "Agent jobs",
  "driver": "sandbox",
  "provider": "kubernetes",
  "config": {
    "apiServerUrl": "https://kubernetes.default.svc",
    "namespace": "agent-jobs",
    "token": {"secretKey": "K8S_API_TOKEN"},
    "image": "busybox:1.37"
  }
}
```

Send it with `POST /api/v1/companies/{organizationId}/environments`. Then send `POST .../environments/{id}/probe`. A working environment answers `"ok": true`. The probe runs one Job. In the tests it took about 9 seconds.

To get the CA of another cluster from your kubeconfig:

```sh
kubectl config view --raw --minify -o jsonpath='{.clusters[0].cluster.certificate-authority-data}' | base64 -d > ca.crt
```

| Field | Default | Meaning |
| --- | --- | --- |
| `apiServerUrl` | none | The cluster's API server, `https://` only |
| `namespace` | none | Where the Jobs run. It must exist. |
| `token` | none | A reference to the organization secret that holds the token |
| `image` | `node:24` | The image for each Job |
| `imagePullSecrets` | none | Names of pull secrets that exist in the namespace |
| `cpu`, `memory` | `500m`, `1Gi` | Requested and capped at the same value |
| `startupBudgetSeconds` | `120` | Added to each command's time limit, because the Job's clock starts before the image is pulled |
| `runtimeClassName` | none | A RuntimeClass such as `gvisor` that already exists in the cluster |

## 6. Give an agent the environment

Set the `environmentId` of a Command agent to the environment's ID when you hire it with `POST /api/v1/companies/{organizationId}/agents`. Each run of that agent then runs as a Job. In the test, an agent with the command `uname -a` printed the Job pod's hostname, and Flywheel saved it as the run summary. After the run, the Job and its Secret were gone.

## What to expect

- The output comes back as one stream. Standard error is merged into standard output.
- Output appears when the Job ends. A long command shows nothing until then.
- The filesystem is fresh for each command. Nothing written in one run is there in the next.
- Flywheel replaces exact secret values of 8 characters or more in the output with `[redacted]`.
