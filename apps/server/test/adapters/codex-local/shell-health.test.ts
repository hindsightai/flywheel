import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeCodexShellHealth } from "../../../src/adapters/codex-local/shell-health";

it("requires the configured CLI to actually execute the command with the task's shell settings", async () => {
  const dir = await mkdtemp(join(tmpdir(), "flywheel-shell-test-"));
  try {
    const command = join(dir, "codex");
    await writeFile(command, `#!/bin/sh
[ "$1" = sandbox ] && [ "$3" = 'sandbox_mode="workspace-write"' ] && [ "$5" = 'sandbox_workspace_write.network_access=false' ] && [ "$6" = -- ] && [ "$7" = /bin/pwd ] && exec "$7"
exit 1
`, { mode: 0o700 });
    expect(await probeCodexShellHealth({ command, networkAccess: false }, dir)).toBe(true);
    expect(await probeCodexShellHealth({ command }, dir)).toBe(false);
    await writeFile(command, "#!/bin/sh\necho 'ignoring command'\n");
    expect(await probeCodexShellHealth({ command }, dir)).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
