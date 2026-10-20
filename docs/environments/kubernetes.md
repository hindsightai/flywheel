# The Kubernetes environment

A Kubernetes environment is a namespace in a cluster you already have. Each command becomes one `batch/v1` Job;
when the command finishes, the Job is deleted. Nothing is installed in your cluster — no operator, no custom
resource, no agent on your nodes. If you can `kubectl create job` in a namespace, this works.

Everything below is the whole of what the product needs from your cluster. There is no second page.

## 1. The Service Account, Role and RoleBinding

Pick a namespace. It must already exist — nothing here creates one. Then apply this, with `hindsight`
replaced by the namespace you picked:

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: hos
  namespace: hindsight
---
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: hos
  namespace: hindsight
rules:
  - apiGroups: ["batch"]
    resources: ["jobs"]
    verbs: ["create", "get", "delete"]
  - apiGroups: [""]
    resources: ["pods"]
    verbs: ["get", "list"]
  - apiGroups: [""]
    resources: ["pods/log"]
    verbs: ["get"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: hos
  namespace: hindsight
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: hos
subjects:
  - kind: ServiceAccount
    name: hos
    namespace: hindsight
```

That is a `Role`, not a `ClusterRole`, and it is deliberately the smallest one that works: create, get and
delete Jobs in one namespace, list and get the pods those Jobs make, and read their logs. Nothing else in the
cluster is reachable with it.

## 2. The token and the API server address

```sh
kubectl create token hos --namespace hindsight --duration=8760h
kubectl config view --minify -o jsonpath='{.clusters[0].cluster.server}'
```

The first prints the token. The second prints the API server address to paste into **API server URL**; it must
be `https://`, and a configuration that is not is refused before anything is saved — a Service Account token
sent over plain http is readable by anything on the path.

The token is stored in this company's vault under `K8S_API_TOKEN` and is only ever sent as an
`Authorization: Bearer` header. It is never written into a manifest, never passed as an argument, and never
returned by any endpoint. Rotate it by pasting a new one; nothing else has to change.

**A private certificate authority.** The server uses Node's own TLS trust store. If your API server presents a
certificate from a private CA, set `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` in the server's environment. There is
no field for it, because a CA bundle is a property of the machine the server is on and not of one environment.

## 3. The image

The default is `node:24`. Whatever you choose needs, on its `PATH`:

- `sh` — every command is handed to `sh -c` as one script
- `mkdir` — the working directory is created before the command starts
- whatever the command itself needs

The working directory is `/workspace`, and the provider makes it: the container is given `workingDir:
/workspace` and the script begins with `mkdir -p /workspace && cd /workspace`. Your image does not have to ship
that directory, and `node:24` does not.

`/workspace` is **not** persistent. A Job gets a fresh container, so nothing written during one command is
there for the next one. That is the honest shape of a Job-per-command backend; a persistent workspace arrives
with the workspace model, not here.

If your namespace needs a pull secret, put its name in **Image pull secrets** — the secret must already exist
in the namespace. If it needs a particular identity, put it in **Service account name**.

## 4. Output comes back on one stream

**Everything the command printed comes back as stdout, and stderr is always empty.** This is not an oversight
and it is not a bug worth filing: a pod's log is a single merged stream, and once Kubernetes has merged the two
there is no way to take them apart again. A command's error output is in the output — it is just not labelled.

The same limitation is why incremental output is not available here. A Job's log is read once, after the Job
finishes, so a long command is silent until it ends. The two harnesses that stream their thinking as they work
(`claude_local`, `codex_local`) therefore declare `local` only and cannot be pointed at a Kubernetes
environment; the operator's surface will not offer it.

## 5. Timeouts, and what the startup budget is for

Kubernetes enforces a Job's deadline with `activeDeadlineSeconds`, and **that clock starts when the Job starts,
not when your container does**. It covers admission, scheduling, a cluster autoscaler bringing a node up, and
the image pull. If the deadline were set to exactly the command's own timeout, a sixty-second command behind a
ninety-second image pull would be reported as a timeout for a command that never ran.

So the deadline is the command's own ceiling plus a **startup budget**, 120 seconds by default and a field you
can change. Raise it if your nodes scale from zero or your images are large.

Separately, the provider reads the pod on every poll, so a command that is never going to start says why
instead of waiting the deadline out. An image that cannot be pulled comes back as the cluster's own words:

```
ImagePullBackOff: manifest for node:24 not found
```

and a pod nothing will schedule comes back as

```
Unschedulable: 0/3 nodes are available: insufficient cpu
```

Both appear on the probe panel and on the environment's leases, within one poll, rather than as a timeout
several minutes later with the pods already collected and no log left to read.

## 6. What a run leaves behind

Every Job is labelled, so you can always find what this product made:

```sh
kubectl get jobs -n hindsight -l hindsight-os/company=<company id>
kubectl get jobs -n hindsight -l hindsight-os/environment=<environment id>
```

The Job is deleted when the command finishes. `ttlSecondsAfterFinished` (900 by default) is the backstop for a
delete that did not happen because the server was restarted mid-command: the cluster collects it on its own.

A lease on the environment page is a logical handle, not a running pod. Nothing is held open between commands,
which is also why this provider declares that it does not do reusable leases — there is nothing to reuse.

## 7. What this provider does not do

This list is the point of the page, so read it before you decide this environment is a boundary:

- **No namespace creation.** The namespace is yours and must exist.
- **No NetworkPolicy, no egress control, no CIDR allowlist.** A command can reach whatever your cluster lets a
  pod in that namespace reach.
- **No per-tenant namespaces, no resource quotas, no RuntimeClass, no image allowlist.**
- **No persistent workspace, no custom image templates, no interactive setup, no login terminal.** The provider
  declares all four as unsupported, so the operator's surface does not offer a button for them.
- **No pod exec.** One Job per command, and no second command inside a running pod.

**Isolating a sandbox from your cluster and your hosts is the cluster owner's job, and nothing here verifies
it.** CPU and memory are set, and that is the extent of the containment this provider configures. If you need a
command to be unable to reach the rest of your cluster, apply a `NetworkPolicy` to the namespace, give it a
`RuntimeClass` with a stronger sandbox, and keep the Role as small as the one above. A control that looks like
a boundary and is not one is worse than no control, which is why there are no fields here pretending otherwise.
