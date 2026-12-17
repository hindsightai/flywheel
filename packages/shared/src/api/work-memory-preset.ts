import { z } from "zod";
import { Slug } from "../domain/slug";
import { DeliverableMedia } from "./business-functions";
import { WorkMemoryPolicy } from "./similar-work";

type InstalledType = {
  key: string;
  isDeliverable: boolean;
  deliverableMedia: DeliverableMedia | null;
  fields: readonly { name: string; kind: string }[];
};
type Stage = { id: string; key: string };
const terminalBinding = WorkMemoryPolicy.shape.terminals.element.omit({ stageId: true }).extend({ stageKey: Slug });

const preset = z.strictObject({
  schema: z.literal("work-memory-policy/1"),
  typeKey: Slug,
  isDeliverable: z.boolean(),
  deliverableMedia: DeliverableMedia.nullable(),
  mode: WorkMemoryPolicy.shape.mode,
  commitmentDecisionKey: Slug.optional(),
  captureStopped: z.boolean().optional(),
  terminals: z.array(terminalBinding).max(50),
});

export function exportWorkMemoryPreset(type: InstalledType, stages: readonly Stage[], policy: WorkMemoryPolicy) {
  const valid = WorkMemoryPolicy.parse(policy);
  const terminals = valid.terminals.map(({ stageId, ...binding }) => {
    const stage = stages.find(s => s.id === stageId);
    if (!stage) throw new Error("A mapped stage is missing.");
    return { ...binding, stageKey: stage.key };
  });
  return preset.parse({ schema: "work-memory-policy/1", typeKey: type.key, isDeliverable: type.isDeliverable,
    deliverableMedia: type.deliverableMedia, ...valid, terminals });
}

export function importWorkMemoryPreset(input: unknown, type: InstalledType, stages: readonly Stage[], commitmentKeys: readonly string[] = []): WorkMemoryPolicy {
  const p = preset.parse(input);
  if (p.typeKey !== type.key || p.isDeliverable !== type.isDeliverable || p.deliverableMedia !== type.deliverableMedia) {
    throw new Error("The work type differs.");
  }
  if (p.commitmentDecisionKey && !commitmentKeys.includes(p.commitmentDecisionKey)) throw new Error("The approval key differs.");
  const terminals = p.terminals.map(({ stageKey, evidence, outcome }) => {
    const match = stages.filter(s => s.key === stageKey);
    if (match.length !== 1) throw new Error("A terminal stage key is missing or ambiguous.");
    if (evidence === "bank_confirmation" && (type.isDeliverable || !type.fields.some(f => f.name === "paid-on" && f.kind === "date"))) {
      throw new Error("Bank evidence requires the installed payment date field.");
    }
    if (evidence === "public_youtube" && (!type.isDeliverable || type.deliverableMedia !== "video")) {
      throw new Error("Public YouTube evidence requires a video deliverable.");
    }
    return { stageId: match[0]!.id, evidence, outcome };
  });
  return WorkMemoryPolicy.parse({ mode: "disabled", commitmentDecisionKey: p.commitmentDecisionKey,
    captureStopped: p.captureStopped, terminals });
}
