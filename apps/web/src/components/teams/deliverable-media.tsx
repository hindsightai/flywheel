"use client";

import { useMemo } from "react";
import { FileText } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Artifact, Case } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { useArtifacts } from "@/lib/api/artifacts";
import { Markdown } from "@/components/markdown";

/**
 * The thing a work item produced, found through the task that produced it.
 *
 * A work item is a case and the file is an artifact, and the only link between them is the task: a case lists
 * its tasks, and an artifact names the task it came out of. So the gallery is read once for the company and
 * indexed by task, and every screen that wants to show a deliverable asks this.
 */
export function useDeliverableMedia(companyId: string) {
  const gallery = useArtifacts(companyId, { kinds: [], search: "" });
  const byTask = useMemo(() => {
    const index = new Map<string, Artifact>();
    // The list is newest first, so the first artifact seen for a task is the one to show.
    for (const artifact of gallery.data?.items ?? []) if (artifact.taskId && !index.has(artifact.taskId)) index.set(artifact.taskId, artifact);
    return index;
  }, [gallery.data]);
  return {
    isPending: gallery.isPending,
    /** What this work item produced, or null when nothing is attached to any of its tasks yet. */
    of: (item: Case): Artifact | null => {
      for (const link of item.tasks) {
        const artifact = byTask.get(link.taskId);
        if (artifact) return artifact;
      }
      return null;
    },
  };
}

/**
 * The deliverable itself, as the object on the screen.
 *
 * A video plays. An image renders. Anything else shows its own opening lines, because a card with a grey
 * glyph on it says nothing about which deliverable it is. A deliverable with no file shows `text`, the work
 * item's own words.
 */
export function DeliverableMedia({ artifact, text = "", className, autoPlayable = true }: { artifact: Artifact | null; text?: string; className?: string; autoPlayable?: boolean }) {
  const t = useTranslations("deliverables");
  const box = cn("flex w-full items-center justify-center overflow-hidden rounded-lg border border-border bg-muted", className);
  if (!artifact && text.trim()) {
    // A text deliverable, such as a card, is its own words. The work item carries them, and no file ever will.
    return (
      <div data-testid="deliverable-text" className={cn(box, "items-start justify-start bg-card p-3")}>
        <Markdown className="gap-1.5 text-[12px] leading-5">{text}</Markdown>
      </div>
    );
  }
  if (!artifact) {
    return (
      <div className={box}>
        <span className="p-4 text-[12px] text-muted-foreground">{t("nothingAttached")}</span>
      </div>
    );
  }
  const type = artifact.asset?.contentType ?? "";
  if (artifact.asset && type.startsWith("video/")) {
    return (
      /* `preload="metadata"` and no autoplay: the server answers a Range request, so the player seeks without pulling the whole file. */
      <video data-testid="deliverable-video" className={box} controls={autoPlayable} preload="metadata" src={artifact.asset.url}>
        <track kind="captions" />
      </video>
    );
  }
  if (artifact.asset && type.startsWith("image/")) {
    /* A plain img: the bytes come from our own asset route, which Next cannot optimise. */
    return <img data-testid="deliverable-image" className={box} alt={artifact.title} src={artifact.asset.url} />;
  }
  const opening = artifact.body ?? artifact.preview ?? "";
  return (
    <div className={cn(box, "items-start justify-start p-3")}>
      {opening ? (
        <p className="line-clamp-6 whitespace-pre-wrap text-[12px] leading-5 text-foreground">{opening}</p>
      ) : (
        <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
          <FileText className="size-4" aria-hidden />
          {artifact.title}
        </span>
      )}
    </div>
  );
}
