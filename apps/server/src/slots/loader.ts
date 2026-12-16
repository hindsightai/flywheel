import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { missingSlotMethods, SLOT_METHODS, SLOT_NAMES, type SlotContext, type SlotName, type SlotProvides, type Slots } from "@hindsightai/shared";

/** The server does not start. The message is one sentence that names the variable to fix. */
export class SlotLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SlotLoadError";
  }
}

export interface LoadedSlots {
  slots: Slots;
  /** The slots that a variable named. The others are their defaults. */
  loaded: ReadonlySet<SlotName>;
  /** The screens that the slots give the web. A screen is on when one slot says so. */
  provides: SlotProvides;
}

export interface LoadSlotsOptions {
  env: Record<string, string | undefined>;
  /** What every export gets besides its config. */
  context: Omit<SlotContext, "config">;
  defaults: Slots;
}

/** Every `FLYWHEEL_<SLOT>_*` variable except the extension variable: prefix removed, key lowercased, as Hindsight does. */
export function slotConfig(env: Record<string, string | undefined>, slot: SlotName): Record<string, string> {
  const prefix = `FLYWHEEL_${slot}_`;
  const config: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith(prefix) || key === `${prefix}EXTENSION` || value === undefined) continue;
    config[key.slice(prefix.length).toLowerCase()] = value;
  }
  return config;
}

/** A path is read from the working directory. A package name is resolved as Node resolves it. */
function importable(specifier: string): string {
  if (isAbsolute(specifier)) return pathToFileURL(specifier).href;
  if (specifier.startsWith("./") || specifier.startsWith("../")) return pathToFileURL(resolve(process.cwd(), specifier)).href;
  return specifier;
}

const isClass = (value: unknown): value is new (context: SlotContext) => unknown =>
  typeof value === "function" && Function.prototype.toString.call(value).startsWith("class");

async function loadOne(slot: SlotName, value: string, context: SlotContext): Promise<unknown> {
  const variable = `FLYWHEEL_${slot}_EXTENSION`;
  const hash = value.lastIndexOf("#");
  if (hash <= 0 || hash === value.length - 1) throw new SlotLoadError(`${variable} must be "<module>#<export>". It is "${value}".`);
  const specifier = value.slice(0, hash);
  const name = value.slice(hash + 1);
  let module: Record<string, unknown>;
  try {
    module = (await import(importable(specifier))) as Record<string, unknown>;
  } catch (err) {
    throw new SlotLoadError(`${variable} names the module "${specifier}", and the server cannot load it: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!(name in module)) throw new SlotLoadError(`${variable} names the export "${name}", and the module "${specifier}" has no such export.`);
  const exported = module[name];
  let built: unknown;
  try {
    if (isClass(exported)) built = new exported(context);
    else if (typeof exported === "function") built = await (exported as (context: SlotContext) => unknown)(context);
    else built = exported;
  } catch (err) {
    throw new SlotLoadError(`${variable} names "${name}", and building it failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const missing = missingSlotMethods(slot, built);
  if (missing.length > 0) throw new SlotLoadError(`${variable} names "${name}". The ${slot} slot needs the methods ${SLOT_METHODS[slot].join(", ")}, and the export does not have ${missing.join(", ")}.`);
  return built;
}

/**
 * Loads each slot from `FLYWHEEL_<SLOT>_EXTENSION`, or uses its default. The pattern is open-source Hindsight's
 * `extensions/loader.py`. A slot that cannot load stops boot: a server that runs with the wrong person, the
 * wrong bank or no usage check is worse than a server that does not start.
 */
export async function loadSlots(options: LoadSlotsOptions): Promise<LoadedSlots> {
  const slots = { ...options.defaults } as Record<SlotName, unknown>;
  const loaded = new Set<SlotName>();
  for (const slot of SLOT_NAMES) {
    const value = options.env[`FLYWHEEL_${slot}_EXTENSION`];
    if (value === undefined || value === "") continue;
    slots[slot] = await loadOne(slot, value, { ...options.context, config: slotConfig(options.env, slot) });
    loaded.add(slot);
  }
  const typed = slots as unknown as Slots;
  const provides: SlotProvides = { signIn: false, organizationSwitch: false, members: false, billing: false };
  for (const slot of SLOT_NAMES) {
    const given = typed[slot].provides ?? {};
    for (const key of Object.keys(provides) as (keyof SlotProvides)[]) if (given[key] === true) provides[key] = true;
  }
  return { slots: typed, loaded, provides };
}
