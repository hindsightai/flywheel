import { Command } from "commander";
import { VERSION } from "./version";
import { registerOnboardCommand } from "./commands/onboard";
import { registerServiceCommand } from "./commands/service";
import { registerStartCommand } from "./commands/start";
import { registerStopCommand } from "./commands/stop";
import { registerUninstallCommand } from "./commands/uninstall";
import { registerUpdateCommand } from "./commands/update";


export function buildProgram(): Command {
  const program = new Command("hindsight-os")
    .description("Hindsight OS: a company of AI agents on your machine.")
    .version(VERSION)
    .option("-i, --instance <id>", "instance id (default: default, or HOS_INSTANCE)");
  registerOnboardCommand(program);
  registerStartCommand(program);
  registerStopCommand(program);
  registerServiceCommand(program);
  registerUpdateCommand(program);
  registerUninstallCommand(program);
  return program;
}

const program = buildProgram();
program.parseAsync(process.argv).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
