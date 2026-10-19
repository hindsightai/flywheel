import { Command } from "commander";
import { createRequire } from "node:module";
import { registerStartCommand } from "./commands/start";
import { registerStopCommand } from "./commands/stop";

const require = createRequire(import.meta.url);
const { version } = require("../package.json") as { version: string };

export function buildProgram(): Command {
  const program = new Command("hindsight-os")
    .description("Hindsight OS: a company of AI agents on your machine.")
    .version(version)
    .option("-i, --instance <id>", "instance id (default: default, or HOS_INSTANCE)");
  registerStartCommand(program);
  registerStopCommand(program);
  return program;
}

const program = buildProgram();
program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
