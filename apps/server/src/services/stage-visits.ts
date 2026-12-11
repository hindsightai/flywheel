import type { WorkProductActivityRow } from "../repos/work-products";

/** Events come from the full, chronological activity log. An exit establishes a visit even if its entry is missing. */
export function stageVisits(
  events: readonly Pick<WorkProductActivityRow, "kind" | "fromStageId" | "toStageId" | "createdAt">[],
  currentId: string | null,
  enteredStageAt: Date | null,
) {
  const visits: { stageId: string; enteredAt: string | null }[] = [];
  function record(stageId: string | null, at: Date | null) {
    if (stageId === null) return;
    const last = visits.at(-1);
    if (last?.stageId !== stageId) visits.push({ stageId, enteredAt: at?.toISOString() ?? null });
    else if (last.enteredAt === null && at) last.enteredAt = at.toISOString();
  }
  for (const event of events) {
    switch (event.kind) {
      case "created":
      case "moved":
      case "sent_back":
        record(event.fromStageId, null);
        record(event.toStageId, event.fromStageId === event.toStageId ? null : event.createdAt);
        break;
      case "closed":
      case "sent_out":
        record(event.fromStageId, null);
        record(event.toStageId, null);
        break;
    }
  }
  record(currentId, enteredStageAt);
  return visits;
}
