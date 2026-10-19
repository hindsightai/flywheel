import { homedir } from "node:os";
import { join, resolve } from "node:path";

const INSTANCE_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/** `~/.hindsight-os`, or HOS_HOME (with `~/` expanded). Every instance, the managed CLI copy, and uv live under it. */
export function resolveHome(env: NodeJS.ProcessEnv = process.env): string {
  const userHome = env.HOME ?? homedir();
  const raw = env.HOS_HOME?.trim();
  if (!raw) return join(userHome, ".hindsight-os");
  return resolve(raw.startsWith("~/") ? join(userHome, raw.slice(2)) : raw);
}

/** `default`, or HOS_INSTANCE, or the explicit `--instance`; a slug so it can name files, a launchd label, and a pg0 instance. */
export function resolveInstanceId(env: NodeJS.ProcessEnv = process.env, explicit?: string): string {
  const id = explicit?.trim() || env.HOS_INSTANCE?.trim() || "default";
  if (!INSTANCE_ID.test(id)) throw new Error(`Invalid instance id "${id}": use lowercase letters, digits, and dashes (max 40).`);
  return id;
}

export interface InstancePaths {
  home: string;
  bin: string;
  managedCli: string;
  uv: string;
  instanceId: string;
  root: string;
  config: string;
  envFile: string;
  secretsKey: string;
  postgres: string;
  logs: string;
  run: string;
  pidFile: string;
  stateFile: string;
  /** Touched by the server whenever a company secret changes; the supervisor restarts the memory service on it. */
  credentialSignal: string;
}

export function instancePaths(home: string, instanceId: string): InstancePaths {
  const root = join(home, instanceId);
  const bin = join(home, "bin");
  return {
    home,
    bin,
    managedCli: join(bin, "hindsight-os"),
    uv: join(bin, "uv"),
    instanceId,
    root,
    config: join(root, "config.json"),
    envFile: join(root, ".env"),
    secretsKey: join(root, "secrets.key"),
    postgres: join(root, "postgres"),
    logs: join(root, "logs"),
    run: join(root, "run"),
    pidFile: join(root, "run", "supervisor.pid"),
    stateFile: join(root, "run", "state.json"),
    credentialSignal: join(root, "run", "credentials.changed"),
  };
}

/** The paths for the current process: HOS_HOME / HOS_INSTANCE / `--instance`. */
export function currentPaths(explicitInstance?: string, env: NodeJS.ProcessEnv = process.env): InstancePaths {
  return instancePaths(resolveHome(env), resolveInstanceId(env, explicitInstance));
}
