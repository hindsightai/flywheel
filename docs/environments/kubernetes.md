# The Kubernetes environment

A Kubernetes environment is a namespace in a cluster you already have. Each command becomes one `batch/v1` Job;
when the command finishes, the Job is deleted. Nothing is installed in your cluster: no operator, no custom
resource, no agent on your nodes. If you can create Jobs and Secrets in a namespace, this works.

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
  - apiGroups: [""]
    resources: ["secrets"]
    verbs: ["create", "delete"]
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

This `Role` works in one namespace. It lets the Service Account do these things:

- create, get and delete Jobs
- get and list the pods of those Jobs, and read their logs
- create and delete Secrets, because each command keeps its script in a Secret until the command ends

Kubernetes cannot limit `create` on a Secret to one name, and this `Role` does not limit `delete`. The Service
Account can therefore delete any Secret in the namespace. Use a namespace that holds only this product's work.

**An upgrade needs the `secrets` rule.** A Role without it gives this start failure on every command, and on the
probe panel:

```
The Service Account cannot create the Secret for a command in namespace hindsight. Add secrets: create, delete to its Role. Kubernetes answered 403: ...
```

**A browser needs more.** The Role above runs commands only. A browser session also needs `create`, `delete` and
`patch` on `pods`. A browser pool also needs `get` on `secrets`, because the pool keeps its relay token in one
Secret per environment. That Secret is read through the API each time a warm pod is claimed.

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

The default is `node:24`. Whatever you choose must meet these rules.

**On its `PATH`:**

- `sh`, because the container's command is `sh /run/hos/script`
- `mkdir`, because the script creates the working directory if it is missing
- whatever the command itself needs

**It must work as uid 1000.** The provider sets these on every agent pod, and no field turns them off:

- `runAsNonRoot: true`, `runAsUser: 1000`, `runAsGroup: 1000`, `fsGroup: 1000`
- `seccompProfile: RuntimeDefault`
- `allowPrivilegeEscalation: false`, and `capabilities: { drop: ["ALL"] }`
- `automountServiceAccountToken: false`, so the pod has no token for the Kubernetes API
- `enableServiceLinks: false`, so the pod has no variables for other services. Kubernetes still sets
  `KUBERNETES_SERVICE_HOST` and `KUBERNETES_SERVICE_PORT`

The pod satisfies the `restricted` Pod Security Standard. A test namespace with
`pod-security.kubernetes.io/enforce=restricted` accepted these pods on k3s v1.33.5.

An image that must run as root, or that must write to a path owned by another user, does not work here.

**The root filesystem is read-only.** Only these paths are writable. Each is an `emptyDir` volume:

| Path | Limit | Use |
| --- | --- | --- |
| `/workspace` | 10Gi | The working directory |
| `/home/hos` | 2Gi | `HOME`, for example the npm cache |
| `/tmp` | 4Gi | `TMPDIR` |

The provider sets `HOME=/home/hos` and `TMPDIR=/tmp` in the container's env. These two values are the only env
on the pod. A command that writes anywhere else gets an error. `/workspace`, `/home/hos` and `/tmp` do not need
to exist in your image.

The kubelet evicts a pod that goes over a limit. The eviction fails the command. Nothing here tested an eviction.

These volumes are **not** persistent. A Job gets a fresh container, so nothing written during one command is
there for the next one. A persistent workspace does not exist yet.

**Secrets are in a Secret, for one command.** A command's environment and its standard input can hold the run's
API key, harness secrets and the prompt. The provider does these things:

1. It creates the Job. The Job holds the path `/run/hos/script` and no script text.
2. It creates a Secret with a name that is random for each command. The Secret holds the whole script. Its owner is
   the Job.
3. The kubelet mounts the Secret read-only at `/run/hos`, with mode `0440`.
4. When the command ends, the provider deletes the Secret, reads the log, and deletes the Job.

The pod can start before the Secret exists. The kubelet retries the mount. The gap between the two creates was 4
to 24 ms on k3s v1.33.5. With the image already on the node, the command started about 450 ms after the Job create. A Job
whose Secret create fails is deleted, and the command gets a start failure.

A server that stops during a command leaves both objects. The Job's deadline ends the command, the cluster removes
the Job after its TTL, and garbage collection then removes the Secret. With the defaults, that Secret can live for
about 32 minutes: a deadline of 1020 seconds and a TTL of 900 seconds.

**A refused Secret create gives no message from the cluster.** That one request carries the script, and a webhook's
message can quote it. The start failure gives the status, the reason, and a sentence for a 403 or for a size problem.
To see a webhook's message, read the webhook's own log.

One Secret can hold 1 MiB. A larger script gets a start failure that states its size. A single command-line
argument has a separate Linux limit of 128 KiB. The sandbox backend passes the prompt as one argument, so a prompt
over that limit exits 126 with `Argument list too long`.

If your namespace needs a pull secret, put its name in **Image pull secrets**. The secret must already exist in
the namespace. If it needs a particular identity, put it in **Service account name**. The pod still gets no token
for that identity.

**A stronger sandbox.** Put the name of a `RuntimeClass` in **Runtime class name**, for example `gvisor`. The
provider sets it on agent pods only. It sets no default, and the `RuntimeClass` must already exist in your cluster.

## 4. Output comes back on one stream

**Everything the command printed comes back as stdout, and stderr is always empty.** This is not an oversight
and it is not a bug worth filing: a pod's log is a single merged stream, and once Kubernetes has merged the two
there is no way to take them apart again. A command's error output is in the output — it is just not labelled.

**The log has a limit of 8 MiB.** The provider asks the cluster for at most 8 MiB and stops reading there, so a flood
of output cannot fill the server's memory. A log that reaches the limit ends with a marker line, and the rest is lost.
The kubelet also rotates a large log, so a flood can return only the newest part of its output.

**The output loses exact secret values.** The provider replaces the command's env values and its own credentials with
`[redacted]`, because `cat /run/hos/script` would otherwise put every secret in the run log. This catches exact
values of 8 characters or more. It does not catch a value that was encoded, split or changed. It also replaces an env
value that is not secret, such as a run id.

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

The provider reads the pod on every poll. A node can still arrive and a registry can recover, so the provider waits
out the startup budget before it reports these as a start failure. An image that cannot be pulled comes back as the
cluster's own words:

```
ImagePullBackOff: manifest for node:24 not found
```

and a pod nothing will schedule comes back as

```
Unschedulable: 0/3 nodes are available: insufficient cpu
```

Both appear on the probe panel and on the environment's leases when the startup budget ends. They do not wait for
the deadline. An invalid image name or a container that cannot be created is a start failure at the next poll.

**A failed API read does not end a command.** The command runs in the cluster, so the provider retries a failed read
until its watch ends. Only a 404 stops it early. If reads still fail when the watch ends, the command fails with the
cluster's words.

The provider finds a command's pod by the label `batch.kubernetes.io/controller-uid`, so the cluster must be
Kubernetes 1.27 or later.

## 6. What a run leaves behind

Every Job and every script Secret has labels, so you can find what this product made:

```sh
kubectl get jobs,secrets -n hindsight -l hindsight-os/company=<company id>
kubectl get jobs,secrets -n hindsight -l hindsight-os/environment=<environment id>
```

The provider deletes the Secret and the Job when the command finishes, and the Job's delete removes its pod.
`ttlSecondsAfterFinished` (900 by default) is the backstop for a delete that did not happen, for example when the
server restarted during a command. The cluster removes the Job, and garbage collection then removes the Secret
through its owner reference.

Each pod has the label `hindsight-os/role: agent`. `deploy/kubernetes/agent-networkpolicy.yaml` selects that label.

A lease on the environment page is a logical handle and does not name a running pod. Nothing stays open between
commands, so this provider declares that it does not do reusable leases.

## 7. What this provider does and does not contain

**What the provider sets on every agent pod:** section 3 lists it. The settings limit what a command can do to the
node and to the Kubernetes API. CPU and memory are also set.

**What the operator must apply.** Apply the network policy to each namespace:

```sh
kubectl apply -n hindsight -f deploy/kubernetes/agent-networkpolicy.yaml
```

It denies all ingress and allows DNS and public IPv4 addresses. It blocks private networks, the metadata server, and
any address of the cluster in those ranges. **A namespace without it allows everything.** The provider does not
create it and does not check that it exists. Your network plugin must enforce NetworkPolicy, and nothing here checks
that either.

**What is still not done:**

- **No limit on public hostnames.** With the policy, an agent can reach any public address. Nothing limits
  egress by hostname.
- **A delay before the policy applies to a new pod.** A network plugin can install the rules after the pod starts.
  On k3s v1.33.5, a command reached the API server's service address for the first 64 to 953 ms of its life. A
  command that connects at once can reach internal addresses in that time, even with the policy applied. Test your
  own plugin before you depend on this policy.
- **A public address of the cluster stays reachable.** On a managed cluster, the API server and the nodes can have
  public addresses. Add them to `except` in the policy. Pods and services with public addresses need the same.
- **IPv6 is blocked by omission.** The policy allows only IPv4. An agent that needs IPv6 needs another rule.
- **NodeLocal DNS is blocked.** A cluster that uses it at `169.254.20.10` needs one more egress rule for that address.
- **Another policy can widen this one.** Kubernetes adds policies together. Any other policy that selects these pods
  can allow more.
- **A server with a private address.** If the server's public URL resolves to a private address, an agent cannot
  reach it under the policy. Add one more egress rule for that address.
- **The script is readable while the command runs.** Anyone who can read Secrets in the namespace can read it, and
  so can anyone who can exec into the pod. Every process in the pod can read `/run/hos/script`, including a process
  whose environment was cleared. The Secret is stored as your cluster stores any Secret. Nothing here turns on
  encryption of Secrets at rest.
- **A pod the cluster refuses reads as a timeout.** A missing `RuntimeClass`, a missing `serviceAccountName`, a quota
  refusal or a Pod Security refusal stops the Job's controller from creating the pod. The cause is only in the Job's
  events, and the Role cannot read events. The provider reports a timeout when the deadline ends. `kubectl describe
  job` shows the cause.
- **`runtimeClassName` was tested with the `runc` handler only.** Nothing here tested gVisor or Kata.
- **Browser pods have only one of these settings.** Browser pods and pool pods get
  `automountServiceAccountToken: false` and nothing else from section 3. `browser-networkpolicy.yaml` covers them.
- **No namespace creation.** The namespace must exist.
- **No per-tenant namespaces, no resource quotas, no image allowlist.**
- **No persistent workspace, no custom image templates, no interactive setup, no login terminal.** The provider
  declares all four as unsupported, so the operator's surface does not offer a button for them.
- **No pod exec.** One Job per command, and no second command inside a running pod.

**Isolating a sandbox from your cluster and your hosts stays the cluster owner's job.** These settings do not
replace a `RuntimeClass` with a stronger sandbox, and the kernel is still shared without one. Keep the Role as small
as the one above.
