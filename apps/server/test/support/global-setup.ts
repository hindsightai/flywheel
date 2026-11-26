import { dropTemplateDatabase, dropWorkerDatabases, prepareTemplateDatabase, TEMPLATE_DATABASE_ENV } from "@hindsight-os/db/testing";

/**
 * Runs once per Vitest run, before any worker starts. It migrates `hindsight_os_test_template` from empty, and each
 * worker then copies it to `hindsight_os_test_<worker id>` (see `createTestDatabase`). Workers inherit this
 * process's environment, which is how they learn the template is ready.
 *
 * The first step drops every worker database a crashed run left. Two runs at once would drop each other's, so
 * one server Vitest process runs at a time.
 */
export default async function setup(): Promise<() => Promise<void>> {
  process.env[TEMPLATE_DATABASE_ENV] = await prepareTemplateDatabase();
  return async () => {
    await dropWorkerDatabases();
    await dropTemplateDatabase();
  };
}
