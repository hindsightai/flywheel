import type { EnvironmentConfigField } from "@hindsight-os/shared";

/**
 * What an `ssh` environment is configured with. The list lives beside the backend that reads it (Task 5) rather
 * than in the service, so a field and the code that uses it cannot drift apart.
 *
 * These labels and hints are a driver's own field vocabulary, which is the one declared exemption from "every
 * operator-facing sentence lives in en.json": they are about the configuration, never about the operator's
 * situation, and they name no run, task, agent, company or time.
 */
export const SSH_CONFIG_FIELDS: EnvironmentConfigField[] = [
  { key: "host", label: "Host", kind: "text", required: true, placeholder: "build.internal" },
  { key: "user", label: "User", kind: "text", required: true },
  { key: "port", label: "Port", kind: "number", required: false, default: 22 },
  {
    key: "privateKey",
    label: "Private key",
    kind: "secret",
    required: false,
    derivedSecretKey: "SSH_PRIVATE_KEY",
    hint: "Leave empty to use the agent forwarding or key the server already has.",
  },
  { key: "remoteCwd", label: "Working directory", kind: "text", required: false, hint: "Where commands run. Defaults to the login directory." },
];
