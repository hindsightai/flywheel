import { z } from "zod";
import { Id } from "../domain/slug";

/**
 * A browser an agent is driving on a task, which a person can watch and take over.
 *
 * Two providers share this contract: Browser Use Cloud (a hosted browser; part 1) and a Chromium this
 * instance runs itself (part 2). A `TaskBrowser` is what the task's Browser tab shows either way: the
 * session the agent owns, the state of its current run, what it has cost, and when it will close on its own.
 */
export const BROWSER_PROVIDERS = ["browser_use_cloud", "self_hosted"] as const;
export const BrowserProvider = z.enum(BROWSER_PROVIDERS);
export type BrowserProvider = z.infer<typeof BrowserProvider>;

/** A browser nobody is looking at closes after this long; presence pings from the tab renew it. */
export const BROWSER_IDLE_MS = 10 * 60 * 1000;

/** Remote viewport sizes, so a person can see what the agent sees on a phone or a desktop. */
export const BROWSER_VIEWPORT_PRESETS = [
  { id: "phone", label: "Phone", width: 390, height: 844 },
  { id: "tablet", label: "Tablet", width: 768, height: 1024 },
  { id: "laptop", label: "Laptop", width: 1280, height: 800 },
  { id: "desktop", label: "Desktop", width: 1440, height: 900 },
] as const;
export const BrowserViewportPreset = z.enum(["fit", "default", "phone", "tablet", "laptop", "desktop"]);
export type BrowserViewportPreset = z.infer<typeof BrowserViewportPreset>;
export const BrowserViewportRequest = z.object({ preset: BrowserViewportPreset }).meta({ id: "BrowserViewportRequest" });
export type BrowserViewportRequest = z.infer<typeof BrowserViewportRequest>;

export const BROWSER_SESSION_STATUSES = ["starting", "running", "idle", "stopping", "closed", "failed"] as const;
export const BrowserSessionStatus = z.enum(BROWSER_SESSION_STATUSES);
export type BrowserSessionStatus = z.infer<typeof BrowserSessionStatus>;
export const BROWSER_RUN_STATUSES = ["creating", "queued", "running", "completed", "failed", "cancelled"] as const;
export const BrowserRunStatus = z.enum(BROWSER_RUN_STATUSES);
export type BrowserRunStatus = z.infer<typeof BrowserRunStatus>;

export const TaskBrowser = z
  .object({
    /** The browser instance; what the viewer and the controls address. Equal to the session id until the provider has opened one. */
    id: Id,
    sessionId: Id,
    taskId: Id,
    agentId: Id,
    connectionId: Id,
    provider: BrowserProvider,
    status: BrowserSessionStatus,
    runStatus: BrowserRunStatus.nullable(),
    /** The run's last word on what it is doing, from the provider's events. */
    progress: z.string().nullable(),
    result: z.string().nullable(),
    costCents: z.number().int().nonnegative(),
    /** When an idle browser closes unless somebody is watching or pressed Keep open. */
    idleDeadline: z.iso.datetime().nullable(),
    keepOpen: z.boolean(),
    /** The provider's own lifetime for the browser, which nothing here extends. */
    expiresAt: z.iso.datetime().nullable(),
    error: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: "TaskBrowser" });
export type TaskBrowser = z.infer<typeof TaskBrowser>;
export const TaskBrowserList = z.object({ items: z.array(TaskBrowser) }).meta({ id: "TaskBrowserList" });

/** The live view. The URL carries a viewer credential, so it is answered to the tab and kept in memory there, never stored. */
export const BrowserViewer = z.object({ url: z.string(), viewport: BrowserViewportPreset }).meta({ id: "BrowserViewer" });
export type BrowserViewer = z.infer<typeof BrowserViewer>;

/** `cancel` stops the run and keeps the browser; `end` closes the browser; `keep_open` waives the idle close. */
export const BrowserControl = z.object({ action: z.enum(["cancel", "end", "keep_open"]) }).meta({ id: "BrowserControl" });
export type BrowserControl = z.infer<typeof BrowserControl>;

/** A saved browser profile at the provider: logins that persist between sessions. Named here, never its contents. */
export const BrowserProfile = z.object({ id: z.string(), name: z.string().nullable() }).meta({ id: "BrowserProfile" });
export const BrowserProfileList = z.object({ items: z.array(BrowserProfile) }).meta({ id: "BrowserProfileList" });

/** Per-connection settings: which saved profiles an agent may open, and the most one run may cost. */
export const BrowserSettings = z
  .object({ allowedProfileIds: z.array(z.string().min(1).max(200)).max(100).default([]), maxCostUsd: z.number().positive().finite().nullable().default(null) })
  .meta({ id: "BrowserSettings" });
export type BrowserSettings = z.infer<typeof BrowserSettings>;

/** What a person does in a self-hosted browser's live view, replayed by the server with its own mouse and keyboard. */
export const BrowserInputEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("mouse"), kind: z.enum(["down", "up", "move"]), x: z.number().finite(), y: z.number().finite(), button: z.enum(["left", "right", "middle"]).optional(), clickCount: z.number().int().min(1).max(3).optional() }),
  z.object({ type: z.literal("wheel"), x: z.number().finite(), y: z.number().finite(), deltaX: z.number().finite(), deltaY: z.number().finite() }),
  z.object({ type: z.literal("key"), kind: z.enum(["down", "up"]), key: z.string().min(1).max(32), code: z.string().max(32), modifiers: z.number().int().min(0).max(15).optional() }),
  z.object({ type: z.literal("text"), text: z.string().min(1).max(4000) }),
]);
export type BrowserInputEvent = z.infer<typeof BrowserInputEvent>;
export const BrowserInputBatch = z.object({ events: z.array(BrowserInputEvent).min(1).max(200) }).meta({ id: "BrowserInputBatch" });
export type BrowserInputBatch = z.infer<typeof BrowserInputBatch>;
