import { useTranslations } from "next-intl";
import type { MailThread, TaskComment } from "@hindsightai/shared";
import { Link } from "@/i18n/navigation";
import { useArtifact } from "@/lib/api/artifacts";
import { DeliverableMedia } from "@/components/teams/deliverable-media";

export function AssignmentReplyOption({ state }: { state: NonNullable<MailThread["assignmentState"]> }) {
  const t = useTranslations("mailbox");
  const working = state === "working";
  return (
    <label className="flex items-center gap-2 text-sm">
      <input key={state} type="checkbox" name="assignmentAction" value={working ? "pause" : "resume"} defaultChecked={working} />
      {working ? t("pauseForDiscussion") : t("resumeWithReply")}
    </label>
  );
}

export function DeliveredResult({ companyId, slug, item }: {
  companyId: string;
  slug: string;
  item: NonNullable<TaskComment["deliveredWork"]>[number];
}) {
  const { data } = useArtifact(companyId, item.mediaArtifactId);
  return (
    <div className="mt-3 grid min-w-0 gap-2">
      <Link className="w-fit break-words font-medium text-primary underline underline-offset-4"
        href={`/c/${slug}/work/${item.workProductId}?revision=${item.revisionId}`}>{item.title}</Link>
      {data?.asset && <DeliverableMedia artifact={data} className="max-h-[48vh] max-w-full object-contain" />}
    </div>
  );
}
