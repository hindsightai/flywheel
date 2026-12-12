import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { codexHomeOf } from "./rollout";

/**
 * The models Codex 0.166.0 offers, in the order its picker lists them. The ids and the order come from
 * `~/.codex/models_cache.json`, which the CLI fills from the server. The cache also holds hidden models; this list
 * leaves them out. Each detail says when to pick the model, in fewer words than the CLI's own text.
 */
export const CODEX_MODELS = [
  { id: "gpt-6.1-sol", detail: "The newest workhorse. For coding and everyday work." },
  { id: "gpt-6-astra", detail: "The most capable. For the hardest work." },
  { id: "gpt-6.1-terra", detail: "Balanced. For plain, steady work." },
  { id: "gpt-6-sol", detail: "The previous workhorse." },
  { id: "gpt-6-luna", detail: "Fast and cheap. For short, easy work." },
  { id: "gpt-5.6-sol", detail: "Older. The 5.6 workhorse." },
  { id: "gpt-5.6-terra", detail: "Older. Balanced, for plain work." },
  { id: "gpt-5.6-luna", detail: "Older. Fast, for short work." },
];

/**
 * What a hire runs on unless somebody picks otherwise. A catalog role names `opus` or `sonnet`, which Codex does
 * not list, so every role of a catalog install on Codex gets this model (services/harness-model.ts).
 */
export const CODEX_DEFAULT_MODEL = "gpt-6-astra";

/**
 * The reasoning effort a model runs at when the agent's config names none. `gpt-6-astra` runs at medium.
 * The CLI's own default for that model is also medium today, but the run passes `--ignore-user-config`, and the
 * value is sent on every run so a change on the server does not change the run.
 */
export const CODEX_DEFAULT_REASONING_EFFORT: Readonly<Record<string, "low" | "medium" | "high">> = { "gpt-6-astra": "medium" };

/** The installed CLI refreshes this list for its account. Keep the bundled choices for a fresh install. */
export async function codexModels(home = codexHomeOf(process.env)): Promise<typeof CODEX_MODELS> {
  try {
    const cache = JSON.parse(await readFile(join(home, "models_cache.json"), "utf8"));
    const visible = new Map<string, string>();
    for (const model of cache.models) {
      if (model?.visibility === "list" && typeof model.slug === "string" && model.slug.trim() && model.slug.length <= 80) {
        visible.set(model.slug, typeof model.description === "string" ? model.description.slice(0, 200) : "");
      }
    }
    if (visible.size) return Array.from(visible, ([id, detail]) => ({ id, detail }));
  } catch {
    // The cache may be absent or still being written.
  }
  return CODEX_MODELS;
}
