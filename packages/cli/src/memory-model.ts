import * as p from "@clack/prompts";

/**
 * The model that Embedded Hindsight reads runs with. A person chooses it at `onboard` or `configure`. A coding agent
 * sign-in is for the harness that agents run on. It never becomes the model of the memory service.
 */
export const MEMORY_MODEL_PROVIDERS = ["anthropic", "openai", "gemini", "ollama"] as const;
export type MemoryModelProvider = (typeof MEMORY_MODEL_PROVIDERS)[number];

export interface MemoryModel {
  provider: MemoryModelProvider;
  /** The model name, as the provider lists it. */
  model: string;
  /** The address of the Ollama server, for example http://127.0.0.1:11434. Only Ollama has one. */
  baseUrl?: string | undefined;
  /** The API key. Ollama has none. */
  apiKey?: string | undefined;
}

/** The variable that holds the key. Only the memory service reads it, so a harness never bills per token with it. */
export const MEMORY_MODEL_KEY = "HINDSIGHT_API_LLM_API_KEY";

export const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";

/** The default model of each provider in Hindsight. The check below confirms that the provider still lists it. */
export const DEFAULT_MEMORY_MODEL: Readonly<Record<Exclude<MemoryModelProvider, "ollama">, string>> = {
  anthropic: "claude-haiku-4-5-20251001",
  openai: "gpt-4o-mini",
  gemini: "gemini-2.5-flash",
};

export const PROVIDER_LABEL: Readonly<Record<MemoryModelProvider, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  gemini: "Gemini",
  ollama: "Ollama",
};

const KEY_SITE: Readonly<Record<Exclude<MemoryModelProvider, "ollama">, string>> = {
  anthropic: "console.anthropic.com",
  openai: "platform.openai.com",
  gemini: "aistudio.google.com",
};

export const isMemoryModelProvider = (value: string | undefined): value is MemoryModelProvider =>
  value !== undefined && (MEMORY_MODEL_PROVIDERS as readonly string[]).includes(value);

export const needsKey = (provider: MemoryModelProvider): boolean => provider !== "ollama";

/** The address that Hindsight calls. Ollama serves its OpenAI-compatible API under /v1. */
export function hindsightBaseUrl(model: { provider: string; baseUrl?: string | undefined }): string | undefined {
  if (model.provider !== "ollama" || !model.baseUrl) return undefined;
  return `${model.baseUrl.replace(/\/+$/, "")}/v1`;
}

export type MemoryModelCheck =
  | { ok: true }
  | { ok: false; reason: "unreachable" | "refused" | "no_models" }
  | { ok: false; reason: "status"; status: number }
  | { ok: false; reason: "no_model"; available: string[] };

export type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** The model names that a provider lists for this key or address. */
async function listModels(model: Pick<MemoryModel, "provider" | "baseUrl" | "apiKey">, fetcher: Fetch): Promise<{ names: string[] } | Exclude<MemoryModelCheck, { ok: true } | { reason: "no_model" }>> {
  const key = model.apiKey ?? "";
  const request: Record<MemoryModelProvider, { url: string; headers: Record<string, string> }> = {
    anthropic: { url: "https://api.anthropic.com/v1/models?limit=1000", headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } },
    openai: { url: "https://api.openai.com/v1/models", headers: { authorization: `Bearer ${key}` } },
    // The key goes in a header. A key in the address ends up in proxy and server logs.
    gemini: { url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", headers: { "x-goog-api-key": key } },
    ollama: { url: `${(model.baseUrl ?? DEFAULT_OLLAMA_URL).replace(/\/+$/, "")}/api/tags`, headers: {} },
  };
  const { url, headers } = request[model.provider];
  let response: Awaited<ReturnType<Fetch>>;
  try {
    response = await fetcher(url, { headers, signal: AbortSignal.timeout(15_000) });
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  // Gemini answers 400 to a key that is not valid.
  if (response.status === 401 || response.status === 403 || (model.provider === "gemini" && response.status === 400)) return { ok: false, reason: "refused" };
  if (!response.ok) return { ok: false, reason: "status", status: response.status };
  const body = (await response.json().catch(() => ({}))) as { data?: { id?: unknown }[]; models?: { name?: unknown }[] };
  const names =
    model.provider === "anthropic" || model.provider === "openai"
      ? (body.data ?? []).map((m) => m.id)
      : (body.models ?? []).map((m) => (typeof m.name === "string" && model.provider === "gemini" ? m.name.replace(/^models\//, "") : m.name));
  return { names: names.filter((n): n is string => typeof n === "string") };
}

/** Ollama names a model without a tag `name:latest`. */
const sameModel = (provider: MemoryModelProvider, listed: string, wanted: string) => listed === wanted || (provider === "ollama" && listed === `${wanted}:latest`);

/** Whether the provider takes the key, or answers at the address, and lists the model. */
export async function checkMemoryModel(model: MemoryModel, fetcher: Fetch = fetch as unknown as Fetch): Promise<MemoryModelCheck> {
  const listed = await listModels(model, fetcher);
  if (!("names" in listed)) return listed;
  if (listed.names.length === 0 && model.provider === "ollama") return { ok: false, reason: "no_models" };
  if (listed.names.some((n) => sameModel(model.provider, n, model.model))) return { ok: true };
  return { ok: false, reason: "no_model", available: listed.names };
}

/** Why the model cannot be used, as a person reads it. Null when it can. */
export function memoryModelProblem(check: MemoryModelCheck, model: MemoryModel): string | null {
  if (check.ok) return null;
  const label = PROVIDER_LABEL[model.provider];
  const where = model.provider === "ollama" ? `Ollama at ${model.baseUrl ?? DEFAULT_OLLAMA_URL}` : label;
  switch (check.reason) {
    case "unreachable":
      return model.provider === "ollama" ? `Nothing answers at ${model.baseUrl ?? DEFAULT_OLLAMA_URL}. Start Ollama, or check the address.` : `${label} did not answer. Check this computer's internet connection.`;
    case "refused":
      return `${label} refused the API key. Check the key and enter it again.`;
    case "status":
      return `${where} answered ${check.status} when Hindsight OS asked for its models.`;
    case "no_models":
      return `${where} has no models. Pull one with \`ollama pull\`, then try again.`;
    case "no_model": {
      const some = check.available.slice(0, 8).join(", ");
      return `${where} does not list the model ${model.model}.${some ? ` It lists: ${some}.` : ""}`;
    }
  }
}

/** One line that says which model Embedded Hindsight reads runs with. */
export function describeMemoryModel(model: Pick<MemoryModel, "provider" | "model" | "baseUrl">): string {
  if (model.provider === "ollama") return `Embedded Hindsight reads each run with ${model.model} on Ollama at ${model.baseUrl ?? DEFAULT_OLLAMA_URL}.`;
  return `Embedded Hindsight reads each run with ${model.model} from ${PROVIDER_LABEL[model.provider]}.`;
}

/** What `configure` keeps when a person presses Enter: the model this instance uses now. */
export interface SavedMemoryModel {
  provider?: string | undefined;
  model?: string | undefined;
  baseUrl?: string | undefined;
  apiKey?: string | undefined;
}

/**
 * Asks for the model of Embedded Hindsight: the provider, its key or address, and the model. It checks each answer
 * with the provider and asks again until the provider takes it. Null when the person cancels.
 */
export async function askMemoryModel(saved?: SavedMemoryModel | undefined, fetcher: Fetch = fetch as unknown as Fetch): Promise<MemoryModel | null> {
  let initial: MemoryModelProvider = isMemoryModelProvider(saved?.provider) ? saved.provider : "anthropic";
  for (;;) {
    const now = (v: MemoryModelProvider) => (saved?.provider === v ? " (what it uses now)" : "");
    const provider = await p.select<MemoryModelProvider>({
      message: "Which model should Embedded Hindsight use to learn from runs?",
      initialValue: initial,
      options: [
        ...(["anthropic", "openai", "gemini"] as const).map((v) => ({ value: v, label: `${PROVIDER_LABEL[v]}${now(v)}`, hint: `needs an API key from ${KEY_SITE[v]}` })),
        { value: "ollama" as const, label: `Ollama${now("ollama")}`, hint: "runs models on a computer you choose, no API key" },
      ],
    });
    if (p.isCancel(provider)) return null;
    initial = provider;
    const same = saved?.provider === provider;

    if (provider === "ollama") {
      const address = await p.text({
        message: "Address of Ollama",
        initialValue: (same && saved?.baseUrl) || DEFAULT_OLLAMA_URL,
        validate: (v) => (URL.canParse(v?.trim() ?? "") ? undefined : "Enter an address that starts with http:// or https://."),
      });
      if (p.isCancel(address)) return null;
      const baseUrl = address.trim().replace(/\/+$/, "");
      const listed = await listModels({ provider, baseUrl }, fetcher);
      if (!("names" in listed) || listed.names.length === 0) {
        p.log.warn(memoryModelProblem("names" in listed ? { ok: false, reason: "no_models" } : listed, { provider, baseUrl, model: "" })!);
        continue;
      }
      const model = await p.select<string>({
        message: "Which Ollama model?",
        initialValue: same && saved?.model && listed.names.includes(saved.model) ? saved.model : listed.names[0]!,
        options: listed.names.map((n) => ({ value: n, label: n })),
      });
      if (p.isCancel(model)) return null;
      return { provider, baseUrl, model };
    }

    const keep = same ? saved?.apiKey : undefined;
    const typed = await p.password({
      message: keep ? `${PROVIDER_LABEL[provider]} API key (press Enter to keep the saved key)` : `${PROVIDER_LABEL[provider]} API key`,
      validate: (v) => (v?.trim() || keep ? undefined : "Enter the API key."),
    });
    if (p.isCancel(typed)) return null;
    const apiKey = typed.trim() || keep!;
    if (/[\s#]/.test(apiKey)) {
      p.log.warn("The API key cannot hold a space or a #.");
      continue;
    }
    const name = await p.text({
      message: `${PROVIDER_LABEL[provider]} model`,
      initialValue: (same && saved?.model) || DEFAULT_MEMORY_MODEL[provider],
      validate: (v) => (v?.trim() ? undefined : "Enter the model name."),
    });
    if (p.isCancel(name)) return null;
    const model: MemoryModel = { provider, model: name.trim(), apiKey };
    const problem = memoryModelProblem(await checkMemoryModel(model, fetcher), model);
    if (!problem) return model;
    p.log.warn(problem);
  }
}
