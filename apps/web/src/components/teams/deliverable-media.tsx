"use client";

import { useMemo } from "react";
import { FileText } from "lucide-react";
import { useTranslations } from "next-intl";
import type { Artifact, Task } from "@hindsight-os/shared";
import { cn } from "@hindsight-os/ui";
import { useArtifacts } from "@/lib/api/artifacts";
import { Markdown } from "@/components/markdown";

/**
 * The file a deliverable task produced.
 *
 * An artifact names the task it came out of. So the gallery is read once for the company and indexed by
 * task, and every screen that wants to show a deliverable asks this.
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
    /** What this task produced, or null when nothing is attached to it yet. */
    of: (item: Task): Artifact | null => byTask.get(item.id) ?? null,
  };
}

/**
 * The deliverable itself, as the object on the screen.
 *
 * A video plays. An image renders. A written deliverable shows its opening as Markdown, because a card with a
 * grey glyph on it says nothing about which deliverable it is. A deliverable with no file shows `text`, the
 * task's own words.
 */
export function DeliverableMedia({ artifact, text = "", className, autoPlayable = true }: { artifact: Artifact | null; text?: string; className?: string; autoPlayable?: boolean }) {
  const t = useTranslations("deliverables");
  const box = cn("flex w-full items-center justify-center overflow-hidden rounded-lg border border-border bg-muted", className);
  if (!artifact && text.trim()) {
    // A text deliverable, such as a card, is its own words. The task carries them, and no file ever will.
    return <TextExcerpt box={box} text={text} />;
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
  if (artifact.asset && type.startsWith("audio/")) {
    return <audio aria-label={artifact.title} controls preload="metadata" src={artifact.asset.url} className="w-full" />;
  }
  if (artifact.asset) {
    return <a className="break-words text-primary underline" href={artifact.asset.url} download>{artifact.title}</a>;
  }
  const opening = artifact.body ?? artifact.preview ?? "";
  if (opening.trim()) return <TextExcerpt box={box} text={opening} />;
  return (
    <div className={cn(box, "min-w-0 items-start justify-start break-words p-3")}>
      <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
        <FileText className="size-4" aria-hidden />
        {artifact.title}
      </span>
    </div>
  );
}

/** The Markdown of a written deliverable. The card and the review page render it with the same rules. */
const DELIVERABLE_MARKDOWN = "min-w-0 [&_pre]:whitespace-pre-wrap [&_table]:table-fixed";

/**
 * The opening of a written deliverable, rendered as Markdown, from the top of the box to the bottom.
 *
 * Friction item 5: a document showed its Markdown as raw text and stopped after six lines. The box clips the
 * text at its edge and the fade says the text goes on. The review page shows all of it.
 */
function TextExcerpt({ box, text }: { box: string; text: string }) {
  return (
    // P1: `min-w-0` lets the box shrink inside a grid cell, and `break-words` breaks a long word at the edge.
    <div data-testid="deliverable-text" className={cn(box, "relative min-w-0 items-start justify-start break-words bg-card p-3")}>
      <Markdown className={cn(DELIVERABLE_MARKDOWN, "gap-1.5 text-[12px] leading-5")}>{text}</Markdown>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-card to-transparent" />
    </div>
  );
}

/**
 * A written deliverable in full, rendered as Markdown. The review page shows it as its main content.
 *
 * Friction item 6: the review page showed the cut-off card. Here nothing clips the text and nothing fades it.
 */
export function DeliverableText({ text, slug, className }: { text: string; slug?: string; className?: string }) {
  return (
    <div data-testid="deliverable-text" className={cn("min-w-0 break-words rounded-lg border border-border bg-card px-6 py-5", className)}>
      <Markdown slug={slug} className={cn(DELIVERABLE_MARKDOWN, "gap-2.5 text-[14px] leading-6")}>
        {text}
      </Markdown>
    </div>
  );
}
