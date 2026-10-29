"use client";

import { useTranslations } from "next-intl";
import { connectorIdentity, type SolutionConnection } from "@hindsight-os/shared";
import { Badge } from "@hindsight-os/ui";
import { useConnectorDefinitions } from "@/lib/api/connectors";
import { useCompany } from "@/components/company-context";

/**
 * What the function needs connected, one slot per line.
 *
 * A slot states a connector limit only where the catalogue holds one. 44 of the 1,622 entries in
 * `connectors/catalogue.json` carry a non-empty `methods` array, counted 28 October 2026, and a method is the
 * way a person signs that service in. For the other 1,578 the slot names the tool and what the function needs
 * it for, and claims nothing about how it connects.
 *
 * Three other parts of the connect screen have no field behind them, recorded in UX spec section 5.7: what a
 * connector cannot do, the permission list, and what a slot unblocks. None of them is drawn here.
 */
export function ConnectorSlots({ connections }: { connections: readonly SolutionConnection[] }) {
  const company = useCompany();
  const t = useTranslations("catalog");
  const definitions = useConnectorDefinitions(
    company.id,
    connections.map((slot) => slot.provider),
  );

  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-card">
      {connections.map((slot) => {
        const definition = definitions.get(connectorIdentity(slot.provider));
        const methods = definition?.methods ?? [];
        return (
          <li key={slot.key} data-testid="connector-slot" className="flex flex-col gap-1 px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-medium text-foreground">{slot.label}</span>
              <Badge variant={slot.required ? "outline" : "neutral"}>{slot.required ? t("required") : t("optional")}</Badge>
            </div>
            <p className="text-[12px] text-muted-foreground">{slot.purpose}</p>
            {/* Stated only for the 44. A slot whose provider the catalogue does not describe says nothing here. */}
            {methods.length > 0 ? <p className="text-[12px] text-muted-foreground">{t("connectBy", { methods: methods.map((method) => method.label).join(", ") })}</p> : null}
            {slot.signInUrl === "" ? null : (
              <a href={slot.signInUrl} target="_blank" rel="noreferrer" className="text-[12px] text-primary hover:underline">
                {t("signInAt", { url: slot.signInUrl })}
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}
