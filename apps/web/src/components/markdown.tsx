"use client";

import ReactMarkdown, { type ExtraProps } from "react-markdown";
import type { ReactNode } from "react";
import { reviewMarkdownPositions } from "@/lib/review-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@hindsight-os/ui";
import { omitRepeatedReviewParagraphs } from "@/lib/review-cover";
import { linkifyIdentifiers } from "@/lib/linkify-identifiers";

/**
 * Markdown as React elements (never HTML): raw HTML in the source is skipped, and react-markdown's
 * default urlTransform rejects unsafe link protocols, so there is nothing to sanitize. Styled with
 * DESIGN.md's scale and tokens only. Headings render one level down (a document's `#` is an h2) so a
 * document never adds a second page h1; only http(s) links open in a new tab. `topHeading` is the level of a
 * document's `#`. A text under an h3 of the page gives 4, so the headings of the page stay in order.
 */
export function Markdown({ children, className, slug, topHeading = 2, reviewBlock, reviewHighlights, pinnedReviewMaterial }: { children: string; pinnedReviewMaterial?: string | null | undefined; className?: string | undefined; slug?: string | undefined; topHeading?: 2 | 3 | 4 | undefined; reviewHighlights?: { start: number; end: number }[]; reviewBlock?: (start: number, end: number, content: ReactNode) => ReactNode }) {
  const heading = (depth: number, headingClassName: string) => {
    const Tag = `h${Math.min(6, topHeading + depth - 1)}` as "h2" | "h3" | "h4" | "h5" | "h6";
    const Heading = ({ node: _node, ...props }: React.ComponentProps<"h2"> & { node?: unknown }) => <Tag className={headingClassName} {...props} />;
    return Heading;
  };
  // With an organization to point at, a task identifier written in prose becomes a link to its task.
  const plugins = [remarkGfm, ...(slug ? [linkifyIdentifiers(slug)] : []),
    ...(pinnedReviewMaterial ? [omitRepeatedReviewParagraphs(pinnedReviewMaterial)] : [])];
  return (
    // `break-words` breaks a word that is wider than the box, so the text stays inside its card.
    <div className={cn("flex min-w-0 flex-col gap-3 break-words text-[13px] leading-[19px] text-foreground", className)}>
      <ReactMarkdown
        remarkPlugins={plugins}
        rehypePlugins={reviewBlock ? [[reviewMarkdownPositions, reviewHighlights ?? []]] : []}
        skipHtml
        components={{
          ...(reviewBlock ? { section: ({ node, children }: ExtraProps & { children?: ReactNode }) => reviewBlock(node?.position?.start.offset ?? 0, node?.position?.end.offset ?? 0, children) } : {}),
          h1: heading(1, "mt-2 text-[16px] font-semibold tracking-tight"),
          h2: heading(2, "mt-2 text-[13px] font-semibold"),
          h3: heading(3, "mt-1 text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground"),
          h4: heading(4, "text-[13px] font-semibold"),
          p: ({ node: _node, ...props }) => <p {...props} />,
          ul: ({ node: _node, ...props }) => <ul className="flex list-disc flex-col gap-1 pl-5" {...props} />,
          ol: ({ node: _node, ...props }) => <ol className="flex list-decimal flex-col gap-1 pl-5" {...props} />,
          strong: ({ node: _node, ...props }) => <strong className="font-semibold" {...props} />,
          a: ({ node: _node, href, ...props }) => (
            <a className="font-medium text-primary underline-offset-4 hover:underline" href={href} {...(href && /^https?:\/\//i.test(href) ? { target: "_blank", rel: "noreferrer noopener" } : {})} {...props} />
          ),
          code: ({ node: _node, className: codeClassName, ...props }) => (
            <code className={cn("rounded-[6px] bg-muted px-1 py-0.5 font-mono text-[12px]", codeClassName)} {...props} />
          ),
          pre: ({ node: _node, ...props }) => <pre className="overflow-x-auto rounded-[10px] border border-border bg-muted p-3 font-mono text-[12px] leading-[17px] [&>code]:bg-transparent [&>code]:p-0" {...props} />,
          blockquote: ({ node: _node, ...props }) => <blockquote className="border-l-2 border-border pl-3 text-muted-foreground" {...props} />,
          hr: ({ node: _node, ...props }) => <hr className="border-border" {...props} />,
          table: ({ node: _node, ...props }) => (
            <div className="overflow-x-auto rounded-[10px] border border-border">
              <table className="w-full border-separate border-spacing-0 text-[12px]" {...props} />
            </div>
          ),
          th: ({ node: _node, ...props }) => <th className="border-b border-border bg-muted/40 px-3 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground" {...props} />,
          td: ({ node: _node, ...props }) => <td className="border-b border-border/40 px-3 py-1.5 align-top" {...props} />,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
