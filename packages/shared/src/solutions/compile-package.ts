import { PackageSelection, type PackageCapability, type PackageComponent, type PackageLock, type PackageRelease } from "../api/catalog-packages";
import { Solution } from "../api/solutions";

export interface EffectiveDefinition {
  solution: Solution;
  skills: PackageRelease["skills"];
  documents: PackageRelease["documents"];
  selectedComponents: string[];
  impliedComponents: Record<string, string>;
  stageRequirements: Record<string, PackageCapability[]>;
  targetConstraints: Record<string, NonNullable<PackageComponent["target"]>>;
  bindings: (PackageComponent["bindings"][number] & { component: string })[];
  artifacts: PackageLock["artifacts"];
}

function compatible(provided: PackageCapability, required: PackageCapability) {
  return provided.id === required.id && (required.input === undefined || required.input === provided.input)
    && (required.output === undefined || required.output === provided.output);
}

/** The compiler has established exactly one selected, compatible provider per required capability. */
function selectedProvider(release:PackageRelease,definition:EffectiveDefinition, requirement:PackageCapability) {
  const id = definition.selectedComponents.find(id => release.components[id]!.provides.some(cap => compatible(cap,requirement)));
  if (!id) throw new Error("No selected provider for "+requirement.id);
  return id;
}

export function componentDependencies(release:PackageRelease,definition:EffectiveDefinition,roots:readonly string[]) {
  const result=new Set<string>();
  function add(id:string) {
    if (result.has(id)) return;
    result.add(id);
    const component=release.components[id]!;
    for(const dep of component.dependsOn) add(dep);
    for(const cap of component.requires) add(selectedProvider(release,definition,cap));
  }
  for(const root of roots) add(root);
  return [...result];
}
export function componentsForStage(release:PackageRelease, definition:EffectiveDefinition, stageKey:string|null) {
  const needs=stageKey ? definition.stageRequirements[stageKey] ?? [] : [];
  return componentDependencies(release,definition,needs.map(cap => selectedProvider(release,definition,cap)));
}

function resolveComponents(release: PackageRelease, selection: PackageSelection) {
  const { components, manifest } = release;
  const selected = new Set<string>();
  const excluded = new Set<string>();
  const alternatives = new Set<string>();
  const choiceIds = new Set<string>();
  const implied: Record<string, string> = {};
  for (const choice of manifest.choices) {
    if (choiceIds.has(choice.id)) throw new Error("Duplicate choice " + choice.id);
    choiceIds.add(choice.id);
    const chosen = selection.choices?.[choice.id] ?? choice.default;
    if (!choice.options.includes(chosen)) throw new Error("Invalid option for " + choice.id);
    let contract: PackageCapability | undefined;
    for (const option of choice.options) {
      if (alternatives.has(option)) throw new Error("Component belongs to two choices: " + option);
      alternatives.add(option);
      const provided = components[option]?.provides.filter(p => p.id === choice.capability);
      if (provided?.length !== 1) throw new Error("Option must provide " + choice.capability + ": " + option);
      const impl = provided[0]!;
      if (contract && (contract.input !== impl.input || contract.output !== impl.output)) throw new Error("Incompatible choice contracts: " + choice.id);
      contract = impl;
      if (option === chosen) selected.add(option);
      else excluded.add(option);
    }
  }
  for (const id of Object.keys(selection.choices ?? {})) if (!choiceIds.has(id)) throw new Error("Unknown choice " + id);
  for (const id of Object.keys(selection.components ?? {})) if (!Object.hasOwn(components, id)) throw new Error("Unknown component " + id);
  for (const [id, declaration] of Object.entries(manifest.components)) {
    const explicit = selection.components?.[id];
    if (alternatives.has(id)) {
      if (explicit !== undefined && explicit !== selected.has(id)) throw new Error("Component conflicts with selected option: " + id);
    } else if (!declaration.optional) {
      if (explicit === false) throw new Error("Required component " + id);
      selected.add(id);
    } else if (explicit ?? declaration.default) selected.add(id);
    else if (explicit === false) excluded.add(id);
  }

  function include(id: string, reason: string) {
    if (!Object.hasOwn(components, id)) throw new Error("Missing component " + id);
    if (excluded.has(id)) throw new Error(id + " is required by " + reason);
    if (!selected.has(id)) {
      selected.add(id);
      implied[id] = "Required by " + reason;
    }
  }
  const edges = new Map<string, Set<string>>();
  function dependencies(id: string) {
    if (edges.has(id)) return;
    const deps = new Set(components[id]!.dependsOn);
    edges.set(id, deps);
    for (const dep of deps) {
      include(dep, id);
      dependencies(dep);
    }
  }
  function provider(requirement: PackageCapability, consumer: string) {
    const available = Object.keys(components).filter(id => !excluded.has(id) && components[id]!.provides.some(p => compatible(p, requirement)));
    const chosen = available.filter(id => selected.has(id));
    const candidates = chosen.length ? chosen : available;
    if (!candidates.length) throw new Error("Missing compatible provider of " + requirement.id + " for " + consumer);
    if (candidates.length > 1) throw new Error("Ambiguous providers of " + requirement.id + " for " + consumer);
    const id = candidates[0]!;
    include(id, consumer);
    dependencies(id);
    return id;
  }
  function resolveStages(stages: Record<string, PackageCapability[]>) {
    for (const [stage, needs] of Object.entries(stages)) for (const need of needs) provider(need, stage);
  }
  for (const id of selected) dependencies(id);
  resolveStages(manifest.stageRequirements);
  // Set iteration also visits dependencies discovered by a capability requirement.
  for (const id of selected) {
    const component = components[id]!;
    for (const required of component.requires) edges.get(id)!.add(provider(required, id));
    resolveStages(component.stageRequirements);
  }
  const visited = new Set<string>();
  const active = new Set<string>();
  function visit(id: string) {
    if (active.has(id)) throw new Error("Dependency cycle through " + id);
    if (visited.has(id)) return;
    active.add(id);
    for (const dep of edges.get(id) ?? []) visit(dep);
    active.delete(id);
    visited.add(id);
  }
  const providers = new Set<string>();
  for (const id of selected) {
    visit(id);
    for (const capability of components[id]!.provides) {
      if (providers.has(capability.id)) throw new Error("Ambiguous providers of " + capability.id);
      providers.add(capability.id);
    }
  }
  return { selected: [...selected].sort(), implied };
}

export function compilePackage(release: PackageRelease, input: PackageSelection = {}): EffectiveDefinition {
  const { selected, implied } = resolveComponents(release, PackageSelection.parse(input));
  const base = release.definition;
  const definition = { ...base, roles: [...base.roles], steps: base.steps.map(step => ({ ...step })), documents: base.documents.map(doc => ({ ...doc })),
    routines: [...base.routines], skills: [...base.skills], startingWork: { ...base.startingWork, connections: [...base.startingWork.connections] } };
  const targetConstraints: EffectiveDefinition["targetConstraints"] = {};
  const bindings: EffectiveDefinition["bindings"] = [];
  const artifacts: EffectiveDefinition["artifacts"] = {};
  const stageRequirements = Object.fromEntries(Object.entries(release.manifest.stageRequirements).map(([key, requires]) => [key, [...requires]]));
  const stageSkills = new Map<string, string>();
  for (const id of selected) {
    const component = release.components[id]!;
    if (component.target) targetConstraints[id] = component.target;
    for (const binding of component.bindings) bindings.push({ ...binding, component: id });
    for (const artifact of component.artifacts) {
      if (!Object.hasOwn(release.lock.artifacts, artifact)) throw new Error("Missing locked artifact " + artifact);
      artifacts[artifact] = release.lock.artifacts[artifact]!;
    }
    for (const [stage, requirements] of Object.entries(component.stageRequirements)) (stageRequirements[stage] ??= []).push(...requirements);
    const adds = component.contributes;
    if (!adds) continue;
    definition.roles.push(...adds.roles ?? []);
    definition.steps.push(...(adds.steps ?? []).map(step => ({ ...step })));
    definition.skills.push(...adds.skills ?? []);
    definition.documents.push(...(adds.documents ?? []).map(doc => ({ ...doc })));
    definition.routines.push(...adds.routines ?? []);
    definition.startingWork.connections.push(...adds.connections ?? []);
    for (const [stage, slug] of Object.entries(adds.stageSkills ?? {})) {
      if (stageSkills.has(stage)) throw new Error("Conflicting instructions for " + stage);
      stageSkills.set(stage, slug);
    }
  }
  const stages = new Map(definition.steps.map(step => [step.key, step]));
  for (const stage of [...Object.keys(stageRequirements), ...stageSkills.keys()]) if (!stages.has(stage)) throw new Error("Unknown stage " + stage);
  for (const [stage, slug] of stageSkills) stages.get(stage)!.skill = slug;
  const slots = new Set(definition.startingWork.connections.map(s => s.key));
  for (const binding of bindings) if (!slots.has(binding.slot)) throw new Error("Missing account slot " + binding.slot);
  const skills: EffectiveDefinition["skills"] = {};
  for (const skill of definition.skills) {
    const source = release.skills[skill.slug];
    if (!source) throw new Error("Missing skill source " + skill.slug);
    skills[skill.slug] = source;
  }
  const documents: EffectiveDefinition["documents"] = {};
  for (const doc of definition.documents) {
    const source = release.documents[doc.key] ?? { sourceId: release.manifest.id + "@" + release.manifest.version + "#documents/" + doc.key, body: doc.template };
    doc.template = source.body;
    documents[doc.key] = source;
  }
  return { solution: Solution.parse(definition), skills, documents, selectedComponents: selected, impliedComponents: implied,
    stageRequirements, bindings, targetConstraints, artifacts };
}
