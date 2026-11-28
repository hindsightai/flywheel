import { createClient, createConfig, sdk, type Client } from "@vectorize-io/hindsight-client";
import { describeError } from "@hindsight-os/shared";
import { z } from "zod";
import type { Directive, EnsureBankInput, HindsightBanks, ReflectResult } from "./banks";
import { HindsightError } from "./errors";

export interface RealHindsightOptions {
  /** Hindsight origin, e.g. http://localhost:8888. A trailing slash is dropped. */
  baseUrl: string;
  /** Sent as `Authorization: Bearer …` when set (HOS_HINDSIGHT_API_KEY). */
  apiKey?: string | undefined;
  /** Per-request deadline. Provisioning and counts are small calls; the default suits a local Hindsight. */
  timeoutMs?: number | undefined;
  /** Injected by unit tests; defaults to the global fetch. */
  fetch?: typeof fetch | undefined;
}

export const DEFAULT_TIMEOUT_MS = 5000;
/** A reflect runs an agent loop, so it takes longer than the other calls. */
export const DEFAULT_REFLECT_TIMEOUT_MS = 30_000;

/**
 * What every generated `sdk.*` call resolves to with `throwOnError` off (the default): `data` on a 2xx, otherwise
 * `error` (the parsed body, its text, or the transport error the client caught) plus `response` when one arrived.
 */
interface SdkResult {
  data?: unknown;
  error?: unknown;
  response?: Response | undefined;
}

// The fields Hindsight-OS reads (spec §7). Everything else in the bodies is ignored.
const DirectiveBody = z.object({
  id: z.string(),
  name: z.string(),
  content: z.string(),
  priority: z.number().nullish(),
  is_active: z.boolean().nullish(),
  tags: z.array(z.string()).nullish(),
});
const DirectiveListBody = z.object({ items: z.array(DirectiveBody) });
/** How many directives listDirectives asks for in one page. */
export const DIRECTIVE_PAGE_SIZE = 100;
const ReflectBody = z.object({
  text: z.string(),
  structured_output: z.unknown().nullish(),
  structured_output_error: z.string().nullish(),
  based_on: z
    .object({
      memories: z.array(z.object({ id: z.string().nullish() })).nullish(),
      mental_models: z.array(z.object({ id: z.string() })).nullish(),
      directives: z.array(z.object({ id: z.string() })).nullish(),
    })
    .nullish(),
});

/**
 * The HindsightBanks implementation over the sibling checkout's generated SDK (spec §7). Every call goes through
 * `call()`, which maps HTTP and transport failures to HindsightError { operation, bankId, status?, cause }.
 */
export function createRealHindsight(options: RealHindsightOptions): HindsightBanks {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const headers: Record<string, string> = { "User-Agent": "hindsight-os" };
  if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`;
  const client: Client = createClient(
    createConfig({
      baseUrl: options.baseUrl.replace(/\/+$/, ""),
      headers,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    }),
  );

  async function call(
    operation: string,
    bankId: string,
    run: (signal: AbortSignal) => Promise<SdkResult>,
    accept: { okOn404?: boolean; timeoutMs?: number } = {},
  ): Promise<unknown> {
    const deadline = accept.timeoutMs ?? timeoutMs;
    let result: SdkResult;
    try {
      result = await run(AbortSignal.timeout(deadline));
    } catch (cause) {
      // The generated client catches fetch failures itself; this covers a serializer throwing or a custom fetch that throws synchronously.
      throw new HindsightError({ operation, bankId, message: `Hindsight ${operation} failed: ${describeError(cause)}`, cause });
    }
    if (result.response?.ok) return result.data;
    if (accept.okOn404 && result.response?.status === 404) return undefined;
    throw toHindsightError(operation, bankId, result, deadline);
  }

  const path = (bankId: string) => ({ bank_id: bankId });
  const removeDirective = async (operation: string, bankId: string, id: string): Promise<void> => {
    await call(operation, bankId, (signal) => sdk.deleteDirective({ client, signal, path: { bank_id: bankId, directive_id: id } }), { okOn404: true });
  };
  const listAllDirectives = async (operation: string, bankId: string): Promise<Directive[]> => {
    const all: Directive[] = [];
    for (let offset = 0; ; offset += DIRECTIVE_PAGE_SIZE) {
      const body = await call(operation, bankId, (signal) => sdk.listDirectives({ client, signal, path: path(bankId), query: { active_only: false, limit: DIRECTIVE_PAGE_SIZE, offset } }));
      const page = parse(operation, bankId, DirectiveListBody, body).items;
      all.push(...page.map(toDirective));
      if (page.length < DIRECTIVE_PAGE_SIZE) return all;
    }
  };
  return {
    async ensureBank({ bankId, reflectMission, disposition }: EnsureBankInput) {
      // PUT is create-or-update, so no existence probe (spec §7); the PATCH repeats the mission so a resync never
      // depends on PUT's update semantics for that field.
      await call("ensureBank", bankId, (signal) =>
        sdk.createOrUpdateBank({ client, signal, path: path(bankId), body: { reflect_mission: reflectMission } }),
      );
      await call("ensureBank", bankId, (signal) =>
        sdk.updateBankConfig({
          client,
          signal,
          path: path(bankId),
          body: {
            updates: {
              reflect_mission: reflectMission,
              disposition_skepticism: disposition.skepticism,
              disposition_literalism: disposition.literalism,
              disposition_empathy: disposition.empathy,
            },
          },
        }),
      );
    },

    async deleteBank(bankId) {
      // Absent is the state we want: Hindsight answers 200 for an unknown bank today; a 404 counts as success too.
      await call("deleteBank", bankId, (signal) => sdk.deleteBank({ client, signal, path: path(bankId) }), { okOn404: true });
    },

    async reflect(bankId, input): Promise<ReflectResult> {
      const body = await call(
        "reflect",
        bankId,
        (signal) =>
          sdk.reflect({
            client,
            signal,
            path: path(bankId),
            body: {
              query: input.query,
              ...(input.budget !== undefined ? { budget: input.budget } : {}),
              ...(input.maxTokens !== undefined ? { max_tokens: input.maxTokens } : {}),
              ...(input.responseSchema !== undefined ? { response_schema: input.responseSchema } : {}),
              include: { facts: {} },
            },
          }),
        { timeoutMs: DEFAULT_REFLECT_TIMEOUT_MS },
      );
      const answer = parse("reflect", bankId, ReflectBody, body);
      if (answer.structured_output_error) {
        throw new HindsightError({ operation: "reflect", bankId, message: `Hindsight reflect failed: structured output error: ${answer.structured_output_error}` });
      }
      return {
        text: answer.text,
        structured: answer.structured_output ?? null,
        basedOn: {
          memoryIds: (answer.based_on?.memories ?? []).flatMap((m) => (m.id ? [m.id] : [])),
          mentalModelIds: (answer.based_on?.mental_models ?? []).map((m) => m.id),
          directiveIds: (answer.based_on?.directives ?? []).map((d) => d.id),
        },
      };
    },

    async importTemplate(bankId, template) {
      const body = { version: "1", directives: template.directives.map((d) => ({ name: d.name, content: d.content, priority: d.priority, is_active: d.isActive, tags: [...d.tags] })) };
      await call("importTemplate", bankId, (signal) => sdk.importBankTemplate({ client, signal, path: path(bankId), body }));
    },

    async listDirectives(bankId) {
      return listAllDirectives("listDirectives", bankId);
    },

    async writeDirective(bankId, directive, id) {
      const fields = { name: directive.name, content: directive.content, priority: directive.priority, is_active: directive.isActive, tags: [...directive.tags] };
      const update = (directiveId: string) => call("writeDirective", bankId, (signal) => sdk.updateDirective({ client, signal, path: { bank_id: bankId, directive_id: directiveId }, body: fields }));
      const create = () => call("writeDirective", bankId, (signal) => sdk.createDirective({ client, signal, path: path(bankId), body: fields }));
      let body: unknown;
      try {
        body = id ? await update(id) : await create();
      } catch (err) {
        if (!id || !(err instanceof HindsightError) || err.status !== 404) throw err;
        // The listed directive went before the write. The client lists again and writes once more, by the name.
        const found = (await listAllDirectives("writeDirective", bankId)).find((d) => d.name === directive.name);
        body = found ? await update(found.id) : await create();
      }
      return toDirective(parse("writeDirective", bankId, DirectiveBody, body));
    },

    async deleteDirective(bankId, id) {
      await removeDirective("deleteDirective", bankId, id);
    },
  };
}

function toHindsightError(operation: string, bankId: string, result: SdkResult, timeoutMs: number): HindsightError {
  const status = result.response?.status;
  const reason = describeFailure(result.error, timeoutMs);
  const message =
    status === undefined
      ? `Hindsight ${operation} failed: ${reason || "no response"}`
      : `Hindsight ${operation} failed with HTTP ${status}${reason ? `: ${reason}` : ""}`;
  return new HindsightError({ operation, bankId, message, cause: result.error, ...(status === undefined ? {} : { status }) });
}

/**
 * FastAPI error bodies are `{ detail }`; transport failures are Errors (TimeoutError from the per-call signal); a non-JSON
 * body (an HTML 502 page from a proxy) arrives as its text and is reduced to one short line; anything else is shown as JSON.
 */
function describeFailure(error: unknown, timeoutMs: number): string {
  if (error instanceof DOMException && error.name === "TimeoutError") return `timed out after ${timeoutMs}ms`;
  if (error instanceof Error) return describeError(error);
  if (typeof error === "string") return summarizeText(error);
  if (error && typeof error === "object" && "detail" in error) {
    const detail = (error as { detail: unknown }).detail;
    return typeof detail === "string" ? detail : JSON.stringify(detail);
  }
  if (error === undefined || error === null) return "";
  return JSON.stringify(error);
}

const MAX_TEXT_REASON = 200;

/** Strips tags and collapses whitespace so an HTML error page reads as its visible text, capped at MAX_TEXT_REASON characters. */
function summarizeText(text: string): string {
  const line = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return line.length > MAX_TEXT_REASON ? `${line.slice(0, MAX_TEXT_REASON - 1)}…` : line;
}

function parse<T>(operation: string, bankId: string, schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues.map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`).join("; ");
  throw new HindsightError({ operation, bankId, message: `Hindsight ${operation} returned an unexpected body: ${issues}`, cause: parsed.error });
}

const toDirective = (d: z.infer<typeof DirectiveBody>): Directive => ({ id: d.id, name: d.name, content: d.content, priority: d.priority ?? 0, isActive: d.is_active ?? true, tags: d.tags ?? [] });
