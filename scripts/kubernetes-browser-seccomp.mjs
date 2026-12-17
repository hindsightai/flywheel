// Render the repository's Docker seccomp policy for a Kubernetes Localhost profile.
// The browser runs without Linux capabilities. Docker's conditional rules must be
// resolved before containerd receives the OCI policy.
import { readFileSync } from "node:fs";
const arch = process.argv[2];
const architectures = { arm64: "SCMP_ARCH_AARCH64", amd64: "SCMP_ARCH_X86_64" };
if (!Object.hasOwn(architectures, arch)) throw new Error("Supply the node architecture: arm64 or amd64");
const policy = JSON.parse(readFileSync(new URL("../docker/browser/seccomp.json", import.meta.url), "utf8"));
const target = policy.archMap.find(entry => entry.architecture === architectures[arch]);
const syscalls = [];
for (const { includes = {}, excludes, ...rule } of policy.syscalls) {
  if (excludes || Object.keys(includes).some(key => !["caps", "arches", "minKernel"].includes(key))) {
    throw new Error("Unsupported conditional in Docker seccomp policy");
  }
  // Chromium chroots after entering its own user namespace. The kernel still requires
  // CAP_SYS_CHROOT in that namespace. The container itself receives no capabilities.
  const sandboxChroot = includes.caps?.includes("CAP_SYS_CHROOT") && rule.names.length === 1 && rule.names[0] === "chroot";
  if (includes.caps?.length && !sandboxChroot) continue;
  if (includes.arches && !includes.arches.includes(arch)) continue;
  if (includes.minKernel && includes.minKernel !== "4.8") throw new Error("Review the minimum kernel requirement");
  syscalls.push(rule);
}
console.log(JSON.stringify({
  defaultAction: policy.defaultAction, defaultErrnoRet: policy.defaultErrnoRet,
  architectures: [target.architecture, ...target.subArchitectures], syscalls,
}, null, 2));
