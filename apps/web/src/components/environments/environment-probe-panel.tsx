"use client";

import { useTranslations } from "next-intl";
import type { EnvironmentProbeResult } from "@hindsight-os/shared";
import { Disclosure } from "@/components/disclosure";

/**
 * The three sentences the server can answer a probe with, and the provider's own words underneath them.
 *
 * The split is the point. The sentence is ours and lives in `en.json`, rendered from the `{code, params}` pair the
 * server returns — so no provider ever gets its words spliced into a sentence the product composed. What the
 * provider actually said is shown verbatim and unparsed behind one disclosure, because inventing a nicer sentence
 * for `ImagePullBackOff` would be composing on the cluster's behalf, and an operator looking for an errno wants
 * the errno.
 */
const KNOWN_CODES = new Set(["probe.ok", "probe.failed", "probe.invalidConfig"]);

export function EnvironmentProbePanel({ result, environmentName }: { result: EnvironmentProbeResult; environmentName: string }) {
  const t = useTranslations("environments");
  const key = result.code.startsWith("environments.") ? result.code.slice("environments.".length) : result.code;
  // A code this build has no sentence for still gets a truthful one, and the provider's words are still readable.
  const sentence = KNOWN_CODES.has(key)
    ? t(key, { ...result.params, durationMs: result.durationMs, environment: environmentName })
    : t(result.ok ? "probe.answered" : "probe.didNotAnswer");

  return (
    <div className="flex flex-col gap-3">
      <p role="status" className={result.ok ? "text-[13px] leading-[19px] text-success-text" : "text-[13px] leading-[19px] text-danger-text"}>
        {sentence}
      </p>
      {result.providerMessage ? (
        <Disclosure label={t("probe.providerSaid")}>
          <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-[10px] border border-border bg-card p-3 font-mono text-[12px] leading-[17px] text-muted-foreground">{result.providerMessage}</pre>
        </Disclosure>
      ) : null}
    </div>
  );
}
