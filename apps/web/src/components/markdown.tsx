"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@hindsight-os/ui";
import { useCompanyMaybe } from "@/components/company-context";
import { usePipelines } from "@/lib/api/cases";
import { linkifyIdentifiers } from "@/lib/linkify-identifiers";

/**
 * Markdown as React elements (never HTML): raw HTML in the source is skipped, and react-markdown's
 * default urlTransform rejects unsafe link protocols, so there is nothing to sanitize. Styled with
 * DESIGN.md's scale and tokens only. Headings render one level down (a document's `#` is an h2) so a
 * document never adds a second page h1; only http(s) links open in a new tab.
 */
export function Markdown({ children, className, slug }: { children: string; className?: string | undefined; slug?: string | undefined }) {
  // With a company to point at, an identifier written in prose becomes a link to its task or work item.
  // The pipeline keys say which prefixes name a work item.
  const company = useCompanyMaybe();
  const pipelines = usePipelines(company?.id ?? "", Boolean(slug && company));
  const caseKeys = (pipelines.data?.items ?? []).map((pipeline) => pipeline.key);
  const plugins = slug ? [remarkGfm, linkifyIdentifiers(slug, caseKeys)] : [remarkGfm];
  return (
    <div className={cn("flex flex-col gap-3 text-[13px] leading-[19px] text-foreground", className)}>
      <ReactMarkdown
        remarkPlugins={plugins}
        skipHtml
        components={{
          h1: ({ node: _node, ...props }) => <h2 className="mt-2 text-[16px] font-semibold tracking-tight" {...props} />,
          h2: ({ node: _node, ...props }) => <h3 className="mt-2 text-[13px] font-semibold" {...props} />,
          h3: ({ node: _node, ...props }) => <h4 className="mt-1 text-[11px] font-semibold uppercase tracking-[1.045px] text-muted-foreground" {...props} />,
          h4: ({ node: _node, ...props }) => <h5 className="text-[13px] font-semibold" {...props} />,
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
