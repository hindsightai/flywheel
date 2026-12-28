import type { Command } from "commander";
import { readConfig } from "../config";
import { currentPaths } from "../home";
import { accessHeaders } from "./access-token";

interface CatalogOptions {
  organization?: string;
  team?: string;
  name?: string;
  want?: string;
  answer?: string[];
  instructions?: string;
  digest?: string;
  requestKey?: string;
  choice?: string[];
  component?: string[];
  target?: string[];
}

function pairs(values: string[] = []): Record<string, string> {
  const entries = new Map<string, string>();
  for (const option of values) {
    const match = /^([a-z0-9][a-z0-9-]*)=(.+)$/.exec(option);
    if (!match) throw new Error(`Expected key=value, received ${option}`);
    const key = match[1]!;
    const value = match[2]!;
    if (entries.has(key)) throw new Error(`Duplicate setting for ${key}`);
    entries.set(key, value);
  }
  return Object.fromEntries(entries);
}

export function catalogRequest(mode: "preview" | "apply", releaseId: string, options: CatalogOptions) {
  const components = Object.fromEntries(Object.entries(pairs(options.component)).map(([key, value]) => {
    if (value !== "true" && value !== "false") throw new Error(`Set ${key} to true or false`);
    return [key, value === "true"];
  }));
  const request = {
    releaseId,
    ...(options.organization && { companyId: options.organization }),
    ...(options.team && { teamId: options.team }),
    selection: { choices: pairs(options.choice), components }, targets: pairs(options.target),
  };
  if (mode === "preview") return request;
  if (!options.digest) throw new Error("Pass the preview digest with --digest");
  if (!options.requestKey) throw new Error("Pass a stable --request-key for this installation");
  if (options.team && options.name) throw new Error("Choose an existing team or a new team name");
  return {
    ...request, previewDigest: options.digest, requestKey: options.requestKey,
    input: { ...(options.want && {want: options.want}), ...(options.answer && {answers: pairs(options.answer)}),
      ...(options.instructions && {additionalInstructions: options.instructions}), ...(options.name && { team: {kind: "new", name: options.name} }),
      ...(options.team && {team: {kind: "existing", teamId: options.team}}) },
  };
}

export function registerCatalogCommand(program: Command) {
  const catalog = program.command("catalog").description("Preview and install catalog packages on this instance");
  for (const mode of ["preview", "apply"] as const) {
    const command = catalog.command(`${mode} <release>`)
      .option("--organization <id>", "organization ID")
      .option("--team <id>", "attach to an existing team")
      .option("--choice <pairs...>", "implementation choices, e.g. renderer=local-render")
      .option("--component <pairs...>", "optional components, e.g. narration=true")
      .option("--target <pairs...>", "execution targets, e.g. local-render=local");
    if (mode === "apply") command.requiredOption("--digest <digest>", "reviewed preview digest")
      .requiredOption("--request-key <key>", "unique installation request key, reused on retry")
      .option("--name <name>", "name of a new team")
      .option("--want <goal>", "what the team should do")
      .option("--answer <pairs...>", "answers to the package setup questions")
      .option("--instructions <text>", "additional team instructions");
    command.action(async (release: string, options: CatalogOptions) => {
      const body = catalogRequest(mode, release, options);
      const paths = currentPaths(program.opts<{instance?: string}>().instance);
      const config = readConfig(paths);
      if (!config) throw new Error("Instance configuration missing.");
      const response = await fetch(`http://127.0.0.1:${config.server.port}/api/v1/solutions/${mode}`, {
        method: "POST", headers: {"Content-Type": "application/json", ...accessHeaders(paths)}, body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result?.error?.message ?? `Catalog request failed (HTTP ${response.status})`);
      console.log(JSON.stringify(result, null, 2));
    });
  }
}
