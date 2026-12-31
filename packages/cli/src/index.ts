import { registerCatalogCommand } from "./commands/catalog";
import { registerWorkOutcomeCommand } from "./commands/work-outcomes";
import { registerReviewHandoffCommand } from "./commands/review-handoffs";
import { registerWorkMemoryCommand } from "./commands/work-memory";
import { registerWorkModelCommand } from "./commands/work-model";
import { Command } from "commander";
import { registerBrowserCommand } from "./browser-container";
import { registerMediaCommand } from "./media-install";
import { VERSION } from "./version";
import { registerAccessTokenCommand } from "./commands/access-token";
import { registerConfigureCommand } from "./commands/configure";
import { registerDoctorCommand } from "./commands/doctor";
import { registerOnboardCommand } from "./commands/onboard";
import { registerRollbackCommand } from "./commands/rollback";
import { registerServiceCommand } from "./commands/service";
import { registerStartCommand } from "./commands/start";
import { registerRestartCommand, registerStopCommand } from "./commands/stop";
import { registerTestDriveCommand } from "./commands/test-drive";
import { registerUninstallCommand } from "./commands/uninstall";
import { registerHarnessCommand } from "./commands/harness";
import { registerUpdateCommand } from "./commands/update";


export function buildProgram(): Command {
  const program = new Command("flywheel")
    .description("Flywheel: teams of AI agents on your machine.")
    .version(VERSION)
    .option("-i, --instance <id>", "instance id (default: default, or FLYWHEEL_INSTANCE)");
  registerOnboardCommand(program);
  registerCatalogCommand(program);
  registerConfigureCommand(program);
  registerStartCommand(program);
  registerStopCommand(program);
  registerRestartCommand(program);
  registerServiceCommand(program);
  registerBrowserCommand(program);
  registerMediaCommand(program);
  registerDoctorCommand(program);
  registerWorkModelCommand(program);
  registerWorkMemoryCommand(program);
  registerWorkOutcomeCommand(program);
  registerReviewHandoffCommand(program);
  registerAccessTokenCommand(program);
  registerTestDriveCommand(program);
  registerHarnessCommand(program);
  registerUpdateCommand(program);
  registerRollbackCommand(program);
  registerUninstallCommand(program);
  return program;
}

/**
 * `embedded-postgres` (reached from `start`) installs an exit hook that calls `process.exit(0)` as soon as the event
 * loop empties, which throws away the exit code a command set. So a command that set one exits here instead, after
 * everything it printed has actually been written — `doctor` has to be able to exit non-zero.
 */
async function finish(): Promise<void> {
  const code = process.exitCode;
  if (typeof code !== "number" || code === 0) return;
  await new Promise<void>((resolve) => process.stdout.write("", () => resolve()));
  process.exit(code);
}

const program = buildProgram();
program
  .parseAsync(process.argv)
  .then(finish)
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
