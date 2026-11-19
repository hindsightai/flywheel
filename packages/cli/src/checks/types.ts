import type { DetectedHarnessList } from "@hindsight-os/shared";
import type { InstanceConfig } from "../config";
import type { Exec } from "../exec";
import type { InstancePaths } from "../home";
import type { ServiceStatus } from "../service-manager";

/**
 * One line of `doctor`: what was checked (`name`), what was found (`message`), and the one thing to do about it
 * (`fix`, on a failure or a warning that something can be done about). No codes, no tool output, no stack traces:
 * an operator reading this is already having a bad time.
 */
export interface CheckResult {
  name: string;
  status: "pass" | "warn" | "fail";
  message: string;
  fix?: string | undefined;
}

/** The machine as `doctor` sees it. The real implementations are wired in `commands/doctor.ts`; tests script them. */
export interface CheckContext {
  paths: InstancePaths;
  env: NodeJS.ProcessEnv;
  nodeVersion: string;
  exec: Exec;
  isPortFree: (port: number) => Promise<boolean>;
  healthy: (url: string) => Promise<boolean>;
  harnesses: () => Promise<DetectedHarnessList>;
  serviceStatus: () => Promise<ServiceStatus | null>;
  pgReady: (url: string) => Promise<boolean>;
  /** The server's own search for a Chromium. Tests give one that finds what they say. */
  findChromium: (env: NodeJS.ProcessEnv, dataDir: string) => string | null;
  /** The platform this runs on. Tests set it. */
  platform?: NodeJS.Platform | undefined;
  /** Whether this process runs as root. Tests set it. */
  root?: boolean | undefined;
  /** The media toolkit the media check compares with. Default: the one this CLI carries. Tests set null. */
  mediaToolkit?: string | null | undefined;
}

/**
 * What earlier checks already found out. Everything here is answered once per run, so the same port is not probed
 * twice and the coding agents on the machine are not detected twice (detection spawns the CLIs, which is the slow part).
 */
export interface CheckState {
  /** Null when there is no configuration, or when the file could not be used; the rest of the checks then stay quiet. */
  config: InstanceConfig | null;
  /** Why the configuration could not be used, when a file is there but wrong. */
  configError: string | null;
  service: () => Promise<ServiceStatus | null>;
  harnesses: () => Promise<DetectedHarnessList>;
  /** Is this instance up right now — a live supervisor, or the background service running? */
  running: () => Promise<boolean>;
}

export type Check = (ctx: CheckContext, state: CheckState) => Promise<CheckResult[]>;
