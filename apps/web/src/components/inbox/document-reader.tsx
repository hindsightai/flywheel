"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Expand } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, Dialog, DialogContent, DialogTitle, DialogTrigger } from "@hindsight-os/ui";
import { Markdown } from "@/components/markdown";
import { LineDiffView } from "@/components/documents/line-diff-view";

/** Reading material belongs to this message and carries no decision actions. */
export function SharedDocumentCard({ document, slug, reference = false }: { document: { title: string; body: string }; slug: string; reference?: boolean }) {
  const [open, setOpen] = useState(false);
  const t = useTranslations("mailbox");
  return <DocumentReader documentType={reference ? t("referenceDocument") : undefined} title={document.title} body={document.body} slug={slug} open={open} onOpenChange={setOpen} footer={null} />;
}

export function DocumentReader({ title, body, documentType, previousBody, preview, version, slug, open, onOpenChange, footer, children, wide, reviewVersion, reviewContext }: {
  title: string; body: string; documentType?: string | undefined; previousBody?: string | null | undefined; slug: string;
  preview?: string | undefined; version?: number | undefined; reviewVersion?: number | undefined; reviewContext?: string | undefined;
  open: boolean; onOpenChange: (open: boolean) => void; footer: ReactNode; children?: ReactNode; wide?: boolean;
}) {
  const t = useTranslations("mailbox");
  const article = useRef<HTMLDivElement>(null);
  const [headings, setHeadings] = useState<string[]>([]);
  const customContent = !!children;
  useEffect(() => {
    const content = article.current;
    setHeadings(open && content && !customContent ? Array.from(content.querySelectorAll("h2,h3"), (heading) => heading.textContent ?? "") : []);
  }, [open, body, customContent]);
  const opening = body.trim().slice(0, 320);
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <div className="grid min-w-0 gap-3 rounded-lg border border-border bg-muted/35 p-5">
      <h3 className="break-words text-lg font-semibold">{title}</h3>
      <p className="line-clamp-3 max-w-[68ch] break-words text-sm leading-6 text-muted-foreground">{opening.replace(/^#{1,6}\s+/gm, "").replace(/\*\*/g, "")}{body.trim().length > opening.length && "…"}</p>
      {reviewContext && <p className="text-sm text-muted-foreground">{reviewContext}</p>}
      <DialogTrigger asChild><Button variant={reviewVersion ? "default" : "outline"} size="sm" className="justify-self-start">{!reviewVersion && <Expand aria-hidden className="size-4" />}{reviewVersion ? t("reviewVersion", { version: reviewVersion }) : documentType ? t("readDocumentType", { type: documentType }) : t("readDocument")}</Button></DialogTrigger>
    </div>
    <DialogContent aria-describedby={undefined} className="flex h-dvh max-h-dvh w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-[94dvh] sm:w-[94vw] sm:max-w-6xl sm:rounded-lg">
      <div className="shrink-0 border-b border-border px-5 py-3 pr-14">
        <DialogTitle className="break-words">{title}</DialogTitle>
        {(version || preview) && <div className="mt-1 flex gap-3 text-xs text-muted-foreground">
          {version && <span>{t("documentVersion", { version })}</span>}
          {preview && <a href={preview} target="_blank" rel="noreferrer noopener" className="text-primary hover:underline">{t("openPreview")}</a>}
        </div>}
      </div>
      <div className="flex min-h-0 flex-1">
        {headings.length >= 3 && <nav aria-label={t("documentContents")} className="hidden w-56 shrink-0 overflow-y-auto border-r border-border p-5 md:block">
          <p className="mb-3 text-xs font-medium text-muted-foreground">{t("documentContents")}</p>
          {headings.map((heading, index) => <button type="button" key={index} className="block w-full break-words rounded px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => article.current?.querySelectorAll("h2,h3")[index]?.scrollIntoView({ block: "start" })}>{heading}</button>)}
        </nav>}
        <div tabIndex={0} className="min-h-0 flex-1 overflow-auto overscroll-contain px-5 sm:px-10 [--plan-header-offset:0px]">
          <div ref={article} className={wide ? "mx-auto w-full py-5" : "mx-auto max-w-[70ch] py-7 sm:py-10"}>
            {customContent ? children : <Markdown slug={slug} className="gap-4 text-base leading-7 [&_h2]:mt-5 [&_h2]:text-xl [&_h3]:mt-4 [&_h3]:text-lg">{body}</Markdown>}
            {!children && previousBody != null && <details className="mt-8 border-t border-border pt-4"><summary className="cursor-pointer font-medium">{t("documentChanges")}</summary><LineDiffView body={body} previous={previousBody} /></details>}
          </div>
        </div>
      </div>
      {footer && <div className="grid max-h-[44dvh] shrink-0 gap-2 overflow-auto border-t border-border bg-card px-5 py-3 sm:px-8">{footer}</div>}
    </DialogContent>
  </Dialog>;
}
