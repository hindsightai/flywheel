import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, Search } from "lucide-react";
import { useTranslations } from "next-intl";

// Index inline fragments together, without matching across unrelated paragraphs.
function passages(article: Element, query: string) {
  const hits: { block: HTMLElement; range: Range }[] = [];
  if (!query) return hits;
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  const groups: { block: HTMLElement; nodes: Text[] }[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const block = node.parentElement?.closest<HTMLElement>("p,li,h1,h2,h3,h4,h5,h6,td,th,pre");
    if (!block || !article.contains(block)) continue;
    if (groups.at(-1)?.block !== block) groups.push({ block, nodes: [] });
    groups.at(-1)!.nodes.push(node as Text);
  }
  for (const { block, nodes } of groups) {
    const body = nodes.map(node => node.data).join("");
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
    let offset = 0, node = 0;
    for (const match of body.matchAll(pattern)) {
      const range = document.createRange();
      const end = match.index + match[0].length;
      while (offset + nodes[node]!.length <= match.index) offset += nodes[node++]!.length;
      range.setStart(nodes[node]!, match.index - offset);
      while (offset + nodes[node]!.length < end) offset += nodes[node++]!.length;
      range.setEnd(nodes[node]!, end - offset);
      hits.push({ block, range });
    }
  }
  return hits;
}

/** Search the rendered copy. Editing, annotations and source offsets must not change. */
export function DocumentFind({ article }: { article: Element }) {
  const t = useTranslations("mailbox");
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const text = query.trim();
  const matches = useMemo(() => passages(article, text), [article, text]);
  const current = matches[index];
  useEffect(() => {
    if (!current) return;
    const { block, range } = current;
    block.dataset.findMatch = "";
    if (typeof Highlight !== "undefined") CSS.highlights.set("reader-hit", new Highlight(range));
    const area = block.closest<HTMLElement>("[data-reader-scroll]");
    if (area && range.getBoundingClientRect) {
      const viewport = area.getBoundingClientRect();
      area.scrollTop += range.getBoundingClientRect().top - viewport.top - viewport.height / 2;
    } else block.scrollIntoView?.({ block: "center" });
    return () => {
      delete block.dataset.findMatch;
      if (typeof Highlight !== "undefined") CSS.highlights.delete("reader-hit");
    };
  }, [current]);
  const move = (delta: number) => {
    if (matches.length) setIndex((index + delta + matches.length) % matches.length);
  };
  return <div className="flex min-w-0 items-center gap-1 rounded-md border border-border bg-background px-2 text-sm focus-within:border-primary">
    <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    <input type="search" aria-label={t("findDocument")} placeholder={t("findDocument")} value={query}
      className="min-w-0 flex-1 bg-transparent py-2 outline-none"
      onChange={event => { setQuery(event.target.value); setIndex(0); }}
      onKeyDown={event => {
        if (event.key === "Enter") { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
        if (event.key === "Escape" && query) { event.preventDefault(); setQuery(""); setIndex(0); }
      }} />
    {text && <span role="status" className="shrink-0 text-xs tabular-nums text-muted-foreground">
      {matches.length ? t("findCount", { number: index + 1, total: matches.length }) : t("findEmpty")}
    </span>}
    {matches.length > 1 && <>
      <button type="button" aria-label={t("findPrevious")} className="rounded p-1.5 hover:bg-muted" onClick={() => move(-1)}><ChevronUp aria-hidden className="size-4" /></button>
      <button type="button" aria-label={t("findNext")} className="rounded p-1.5 hover:bg-muted" onClick={() => move(1)}><ChevronDown aria-hidden className="size-4" /></button>
    </>}
  </div>;
}
