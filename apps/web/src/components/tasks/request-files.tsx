"use client";

import { useTranslations } from "next-intl";
import type { RequestAttachment } from "@hindsight-os/shared";
import { useArtifact } from "@/lib/api/artifacts";
import { useDocument } from "@/lib/api/documents";
import { isApiError } from "@/lib/api/client";
import { Markdown } from "@/components/markdown";
import { AttachmentPlayer } from "@/components/tasks/task-attachments";

/**
 * Task 2.1: one file an agent handed over and shows on a request. A sound and a video play, a picture shows, a
 * document shows open and whole, and any other file is a download. 2 Dec 2026: the boss approves what is on the card,
 * so a document is never folded under its title or cut to its preview.
 */
export function RequestFile({ companyId, artifactId, caption = "", optionLabel = "" }: { companyId: string; artifactId: string; caption?: string; optionLabel?: string }) {
  const t = useTranslations("interactions");
  const artifact = useArtifact(companyId, artifactId);
  if (artifact.isPending) return <div className="h-8 w-full max-w-[360px] animate-pulse rounded-[8px] bg-muted" aria-hidden />;
  if (!artifact.data) {
    const gone = isApiError(artifact.error) && artifact.error.status === 404;
    return <p className="text-[12px] text-muted-foreground">{t(gone ? "fileGone" : "fileUnreadable")}</p>;
  }
  const file = artifact.data;
  // The figcaption already says what a captioned picture is, so the picture itself is not read out twice.
  const label = caption || optionLabel || file.title;
  const media = file.asset && /^(audio|video|image)\//.test(file.asset.contentType);
  return (
    <figure className="flex min-w-0 flex-col gap-1" data-testid="request-file">
      {file.asset && media ? <AttachmentPlayer asset={file.asset} alt={caption ? "" : label} label={label} /> : null}
      {file.asset && !media ? (
        <a href={file.asset.url} download className="truncate text-[13px] text-primary underline">
          {file.title || file.asset.filename || t("unnamedFile")}
        </a>
      ) : null}
      {!file.asset ? <RequestDocument companyId={companyId} title={file.title} documentId={file.documentId} body={file.body ?? file.preview} /> : null}
      {caption ? <figcaption className="text-[12px] text-muted-foreground">{caption}</figcaption> : null}
    </figure>
  );
}

/** A document on a request, open and whole: the text of its current revision, or the artifact's own text. */
function RequestDocument({ companyId, title, documentId, body }: { companyId: string; title: string; documentId: string | null; body: string | null }) {
  const document = useDocument(companyId, documentId);
  if (documentId && document.isPending) return <div className="h-24 w-full animate-pulse rounded-[8px] bg-muted" aria-hidden />;
  const text = documentId ? (document.data?.currentRevision.body ?? "") : (body ?? "");
  return (
    <section className="min-w-0 rounded-[8px] border border-border bg-background px-4 py-3" data-testid="request-document" aria-label={title}>
      <h3 className="text-[14px] font-medium text-foreground">{title}</h3>
      <Markdown className="mt-2 max-h-[70vh] min-w-0 overflow-y-auto break-words text-[13px] leading-[19px]">{text}</Markdown>
    </section>
  );
}

/** The files a request shows above its questions or its decision. */
export function RequestFiles({ companyId, attachments }: { companyId: string; attachments: readonly RequestAttachment[] | undefined }) {
  if (!attachments || attachments.length === 0) return null;
  return (
    <div className="flex flex-col gap-3" data-testid="request-files">
      {attachments.map((attachment) => (
        <RequestFile key={attachment.artifactId} companyId={companyId} artifactId={attachment.artifactId} caption={attachment.caption} />
      ))}
    </div>
  );
}
