# Distributed development deployment

This Helm chart runs the web app, API replicas, one elected scheduler, workers, a migration Job, and an internal HTTP/WebSocket gateway. Bring Postgres, Hindsight memory, and a volume that all server roles can mount at the same path. A one-node disposable proof can use ReadWriteOnce. Multiple nodes need ReadWriteMany or an equivalent shared storage backend. The web pods receive only the web access token. Never give an untrusted agent access to this volume or the control-plane Secret.

1. Create a dedicated namespace. Provision a PVC called `hos-instance` and a Secret called `hos-runtime` there. The Secret must contain `HOS_DATABASE_URL`, `HOS_SECRETS_KEY` (32 random bytes hex encoded), and `HOS_ACCESS_TOKEN` (at least 32 characters). Add `HOS_HINDSIGHT_API_KEY` when the memory endpoint requires it. Reuse the same encryption key on upgrades. Back up the databases and the volume together.
2. Build the application runtime image with `scripts/build-app-image.sh --target runtime -t <image>` and make the image accessible to all nodes. Supply the immutable image digest for reproducible rollouts.
3. Install from the repository root using the example below. Set `memoryUrl` to the reachable Hindsight API. The pre-install/pre-upgrade hook completes bootstrap before new pods start. Drain any existing single-host runtime before its first distributed upgrade. Configure an external operator-managed backup before migrations. An image rollback does not undo a database migration.

```sh
helm upgrade --install hos deploy/kubernetes/control-plane -n "$NAMESPACE" \
  --set-string image="$HOS_IMAGE" --set-string memoryUrl="$MEMORY_URL" \
  --set-string publicUrl=http://localhost:3200 --wait --timeout 12m
kubectl -n "$NAMESPACE" port-forward svc/hos-gateway 3200:8080
```

The gateway is a ClusterIP service. Access it over port-forward with the instance token. For an ingress, configure TLS, preserve WebSocket upgrades and use the external origin in publicUrl. The default OSS identity is a single trusted boss. A shared-tenant deployment additionally needs tenant-aware identity, isolation of agent and plugin execution, scoped credentials and restrictive network policies; the existing policies in the parent directory cover labelled agent/browser pods. Evaluate them against the actual DNS and callback endpoints.

For a disposable Kubernetes smoke test, supply `--set smokeMode=true` at install. This enables the fake memory client and fake harness. Use a dedicated namespace explicitly labelled `hindsight-os/disposable=true`. With a dedicated KUBECONFIG and HOS_ACCESS_TOKEN, run:

```sh
node scripts/verify-kubernetes.mjs "$NAMESPACE" hos
```

This writes a synthetic organization, uploads a range fixture via API A, reads it through API B, starts a long run, deletes one API pod, cancels the surviving run through B, and verifies a subsequent task finishes. The smoke does not exercise a real model or prove external publication idempotency.
