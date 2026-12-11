"use client";

import type { InstallPreview } from "@hindsight-os/shared";
import { useTranslations } from "next-intl";

export interface PackageOptions {
  selection: { choices: Record<string, string>; components: Record<string, boolean> };
  targets: Record<string, string>;
}
export const defaultPackageOptions: PackageOptions = { selection: { choices: {}, components: {} }, targets: {} };

const label = (id: string) => id.replaceAll("-", " ");

export function PackageOptionsForm({ plan, value, onChange }: {
  plan: InstallPreview; value: PackageOptions; onChange: (next: PackageOptions) => void;
}) {
  const t = useTranslations("catalog.packages");
  if (!plan.components.length && !plan.setupGaps.length && !plan.blockingIssues.length) return null;
  const componentName = (id: string) => plan.components.find(component => component.id === id)?.label ?? label(id);
  const optionIds = new Set(plan.choices.flatMap(choice => choice.options));
  return <fieldset className="grid gap-3">
    <legend className="text-base font-semibold">{t("components")}</legend>
    {plan.choices.map(choice => <label className="grid gap-1 text-sm" key={choice.id}>
      {choice.label ?? label(choice.id)}
      <select value={value.selection.choices[choice.id] ?? choice.default} onChange={event =>
        onChange({ ...value, selection: { ...value.selection, choices: { ...value.selection.choices, [choice.id]: event.target.value } } })}>
        {choice.options.map(id => <option key={id} value={id}>{componentName(id)}</option>)}
      </select>
    </label>)}
    {plan.components.filter(component => !optionIds.has(component.id)).map(component =>
      <div key={component.id} className="text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={component.selected} disabled={!component.optional || component.implied}
            onChange={event => onChange({ ...value, selection: { ...value.selection, components: { ...value.selection.components, [component.id]: event.target.checked } } })} />
          {componentName(component.id)}
        </label>
        {component.description && <p className="text-muted-foreground">{component.description}</p>}
        {component.reason && <small>{component.reason}</small>}
      </div>)}
    {plan.components.filter(c => c.selected && c.targetId).map(component => <label className="grid gap-1 text-sm" key={component.id}>
      {t("target", { component: componentName(component.id) })}
      <select value={value.targets[component.id] ?? component.targetId} onChange={event =>
        onChange({ ...value, targets: { ...value.targets, [component.id]: event.target.value } })}>
        {plan.targets.map(target => <option key={target.id} value={target.id}>{target.name}</option>)}
      </select>
    </label>)}
    {plan.components.filter(c => c.selected && c.artifacts?.length).map(c => <details className="text-sm" key={c.id}>
      <summary>{t("libraries", { component: componentName(c.id) })}</summary>
      <ul className="list-disc ps-5">{c.artifacts?.map(id => <li key={id}>{label(id)}</li>)}</ul>
    </details>)}
    {(plan.downloads.length > 0 || plan.permissions.length > 0 || plan.paidResources.length > 0) &&
      <details><summary>{t("requirements")}</summary><ul className="list-disc ps-5 text-sm">
        {plan.downloads.map(d => <li key={d.target}>{t("download", { target: d.target, bytes: d.bytes })}</li>)}
        {plan.permissions.map(p => <li key={p}>{t("permission", { value: p })}</li>)}
        {plan.paidResources.map(p => <li key={p}>{t("paid", { value: p })}</li>)}
      </ul></details>}
    {plan.setupGaps.map(gap => <p key={gap} className="text-sm">{gap}</p>)}
    {plan.blockingIssues.map(issue => <p key={issue} role="alert">{issue}</p>)}
  </fieldset>;
}
