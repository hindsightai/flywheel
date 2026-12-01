"use client";

import { useTranslations } from "next-intl";
import type { RequestAttachment } from "@hindsight-os/shared";
import { useArtifact } from "@/lib/api/artifacts";
import { isApiError } from "@/lib/api/client";
import { Markdown } from "@/components/markdown";
import { AttachmentPlayer } from "@/components/tasks/task-attachments";

/**
 * Task 2.1: one file an agent handed over and shows on a request. A sound and a video play, a picture shows, a
 * document opens under its title, and any other file is a download.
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
      {!file.asset ? (
        <details className="min-w-0 text-[13px]">
          <summary className="cursor-pointer text-primary">{file.title}</summary>
          <Markdown className="mt-2 min-w-0 break-words text-[13px] leading-[19px]">{file.body ?? file.preview ?? ""}</Markdown>
        </details>
      ) : null}
      {caption ? <figcaption className="text-[12px] text-muted-foreground">{caption}</figcaption> : null}
    </figure>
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
