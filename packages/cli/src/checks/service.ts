import type { Check } from "./types";

/** Whether anything starts this instance at login, and whether it is up now. */
export const serviceCheck: Check = async (_ctx, state) => {
  if (!state.config) return [];
  const status = await state.service();
  if (!status) {
    return [{ name: "Background service", status: "warn", message: "This computer has no background service manager", fix: "Run `flywheel start` in a terminal and leave it open" }];
  }
  if (!status.installed) {
    return [{ name: "Background service", status: "warn", message: "Not installed; nothing starts it at login", fix: "Run `flywheel service install`" }];
  }
  if (!status.active) {
    return [{ name: "Background service", status: "warn", message: "Installed, not running", fix: "Run `flywheel service start`" }];
  }
  return [{ name: "Background service", status: "pass", message: `Installed and running${status.pid === null ? "" : ` (pid ${status.pid})`}` }];
};
