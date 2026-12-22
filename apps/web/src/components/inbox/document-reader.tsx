"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { DocumentFind } from "./document-find";
import { Expand } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button, Dialog, DialogContent, DialogTitle, DialogTrigger } from "@hindsightai/ui";
import { preferredOpening } from "@/components/teams/deliverable-card";
import { planSections } from "@/lib/plan-sections";
import { Markdown } from "@/components/markdown";
import { LineDiffView } from "@/components/documents/line-diff-view";

/** Reading material belongs to this message and carries no decision actions. */
export function SharedDocumentCard({ document, slug }: { document: { title: string; body: string }; slug: string }) {
  const [open, setOpen] = useState(false);
  return <DocumentReader title={document.title} body={document.body} slug={slug} open={open} onOpenChange={setOpen} footer={null} />;
}

export function DocumentReader({ title, body, messageText, inlinePlan, documentType, previousBody, preview, version, slug, open, onOpenChange, footer, children, wide, reviewVersion, reviewContext, request, coverNote }: {
  title: string; body: string; messageText?: string; inlinePlan?: boolean; documentType?: string | undefined; previousBody?: string | null | undefined; slug: string;
  preview?: string | undefined; version?: number | undefined; reviewVersion?: number | undefined; reviewContext?: string | undefined; request?: ReactNode; coverNote?: ReactNode;
  open: boolean; onOpenChange: (open: boolean) => void; footer: ReactNode; children?: ReactNode; wide?: boolean;
}) {
  const t = useTranslations("mailbox");
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const [headings, setHeadings] = useState<string[]>([]);
  const customContent = !!children;
  const sectionsRef = useRef<HTMLElement[]>([]);
  useEffect(() => {
    if (!open || !content) return;
    const sync = () => {
      const root = customContent ? content.querySelector("[data-review-body]") : content;
      const nodes = Array.from(root?.querySelectorAll<HTMLElement>("h2,h3") ?? []);
      if (nodes[0]?.textContent?.trim() === title.trim()) nodes.shift();
      sectionsRef.current = nodes;
      const names = nodes.map(node => node.textContent?.trim() ?? "");
      setHeadings(previous => previous.length === names.length && previous.every((name, i) => name === names[i]) ? previous : names);
    };
    sync();
    // The review swaps its rendered article for an editor and back without
    // remounting the reader. Only the currently rendered headings are targets.
    const observer = new MutationObserver(sync);
    observer.observe(content, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, [content, open, title, customContent]);
  const jump = (index: number) => {
    const target = sectionsRef.current[index];
    if (!target) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  };
  const article = customContent && headings.length >= 3 && content?.querySelector("[data-review-body]");
  const source = body.trim().slice(0, 12000);
  const sections = planSections(source);
  const headingsInPreview = sections.map(section => section.heading).filter(Boolean);
  // A table of contents cannot tell the approver what the author recommends.
  const firstSection = sections.find(section => section.text.trim());
  const firstParagraph = (reviewVersion && preferredOpening(source)) || (firstSection?.text ?? source).split(/\n\s*\n/).map(block => block.replace(/^#{1,6}\s+.*$/gm, "").trim()).find(Boolean);
  const opening = reviewVersion && firstParagraph && !messageText?.includes(firstParagraph) ? firstParagraph.replace(/^([*_])([^\n]+)\1$/, "$2").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    : headingsInPreview.length > 1 ? headingsInPreview.join(" · ") : (sections[0]?.text || source).split(/\n\s*\n/, 1)[0] ?? "";
  return <Dialog open={open} onOpenChange={onOpenChange}>
    {inlinePlan ? <div className="grid min-w-0 gap-3">
      <Markdown slug={slug} topHeading={3} className="max-w-[68ch] gap-3 break-words text-[15px] leading-6 [&_li+li]:mt-3 [&_h3]:text-base [&_h3]:font-semibold">{body}</Markdown>
      <DialogTrigger asChild><Button variant="ghost" size="sm" className="justify-self-start text-muted-foreground"><Expand aria-hidden className="size-4" />{t("openPlan")}</Button></DialogTrigger>
    </div> : (
    <div className="grid min-w-0 gap-3 border-l-2 border-border py-1 pl-4">
      <h3 className="text-balance break-words text-lg font-semibold">{title}</h3>
      <p className="line-clamp-3 max-w-[68ch] break-words text-sm leading-6 text-muted-foreground">{opening.slice(0, 320).replace(/^#{1,6}\s+/gm, "").replace(/\*\*/g, "")}{opening.length > 320 && "…"}</p>
      {reviewContext && <p className="text-sm text-muted-foreground">{reviewContext}</p>}
      <DialogTrigger asChild><Button variant={reviewVersion ? "default" : "outline"} size="sm" className="justify-self-start">{!reviewVersion && <Expand aria-hidden className="size-4" />}{reviewVersion ? t("reviewVersion", { version: reviewVersion }) : documentType ? t("readDocumentType", { type: documentType }) : t("readDocument")}</Button></DialogTrigger>
    </div>
    )}
    <DialogContent onEscapeKeyDown={event => {
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && active.type === "search" && active.value) event.preventDefault();
    }} aria-describedby={undefined} className="flex h-dvh max-h-dvh w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none p-0 sm:h-[94dvh] sm:w-[94vw] sm:max-w-6xl sm:rounded-lg">
      <div className="shrink-0 border-b border-border px-5 py-3 pr-14">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <DialogTitle className="min-w-0 break-words">{title}</DialogTitle>
          {article && <div className="md:w-72 md:shrink-0"><DocumentFind article={article} /></div>}
        </div>
        {request && <div className="mt-1 max-h-[18dvh] overflow-y-auto text-sm leading-5">{request}</div>}
        {(version || preview) && <div className="mt-1 flex gap-3 text-xs text-muted-foreground">
          {version && <span>{t("documentVersion", { version })}</span>}
          {preview && <a href={preview} target="_blank" rel="noreferrer noopener" className="text-primary hover:underline">{t("openPreview")}</a>}
        </div>}
      </div>
      {headings.length >= 3 && (
        <select className="mx-5 my-2 min-w-0 rounded-md border border-border bg-background px-2 py-2 text-sm md:hidden"
          aria-label={t("documentContents")} value="" onChange={event => jump(Number(event.target.value))}>
          <option value="" disabled>{t("documentContents")}</option>
          {headings.map((heading, index) => <option key={index} value={index}>{heading}</option>)}
        </select>
      )}
      <div className="flex min-h-0 flex-1">
        {headings.length >= 3 && <nav aria-label={t("documentContents")} className="hidden w-56 shrink-0 overflow-y-auto border-r border-border p-5 md:block">
          <p className="mb-3 text-xs font-medium text-muted-foreground">{t("documentContents")}</p>
          {headings.map((heading, index) => <button type="button" key={index} className="block w-full break-words rounded px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => jump(index)}>{heading}</button>)}
        </nav>}
        <div data-reader-scroll tabIndex={0} className="min-h-0 flex-1 overflow-auto overscroll-contain px-5 sm:px-10 [--plan-header-offset:0px] [&_[data-review-body]_h2]:scroll-mt-20 [&_[data-review-body]_h3]:scroll-mt-20">
          <div ref={setContent} className={wide ? "mx-auto w-full py-5" : "mx-auto max-w-[70ch] py-7 sm:py-10"}>
            {coverNote}
            {customContent ? children : <Markdown slug={slug} className="gap-4 text-base leading-7 [&_h2]:mt-5 [&_h2]:text-xl [&_h3]:mt-4 [&_h3]:text-lg">{body}</Markdown>}
            {!children && previousBody != null && <details className="mt-8 border-t border-border pt-4"><summary className="cursor-pointer font-medium">{t("documentChanges")}</summary><LineDiffView body={body} previous={previousBody} /></details>}
          </div>
        </div>
      </div>
      {footer && <div className="grid max-h-[44dvh] shrink-0 gap-2 overflow-auto border-t border-border bg-card px-5 py-3 sm:px-8">{footer}</div>}
    </DialogContent>
  </Dialog>;
}
