/** Record source offsets before rendering. Text transformed by Markdown can still be selected in the source editor. */
interface MarkdownNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: MarkdownNode[];
}

export function reviewMarkdownPositions(ranges: { start: number; end: number }[]) {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  return (tree: MarkdownNode, file: { value: unknown }) => {
    const source = String(file.value);
    const markText = (node: MarkdownNode) => {
      if (!node.children) return;
      node.children = node.children.flatMap((child): MarkdownNode[] => {
        const position = child.position;
        if (child.type === "text" && position?.start.offset != null && position.end.offset != null) {
          const start = position.start.offset;
          const end = position.end.offset;
          const pieces: MarkdownNode[] = [];
          const span = (from: number, to: number, mark: boolean, text: string) => ({
            type: "element", tagName: mark ? "mark" : "span",
            properties: { "data-source-start": from, "data-source-end": to, ...(mark ? {className: "bg-primary/10 text-foreground underline decoration-primary/50 underline-offset-4"} : {}) },
            children: [{ type: "text", value: text }],
          });
          if (source.slice(start, end) !== child.value) return [span(start, end, false, child.value ?? "")];
          let cursor = start;
          for (const range of sorted) {
            if (range.end <= cursor) continue;
            if (range.start >= end) break;
            if (cursor < range.start) pieces.push(span(cursor, range.start, false, source.slice(cursor, range.start)));
            const from = Math.max(cursor, range.start);
            cursor = Math.min(end, range.end);
            pieces.push(span(from, cursor, true, source.slice(from, cursor)));
          }
          if (cursor < end) pieces.push(span(cursor, end, false, source.slice(cursor, end)));
          return pieces;
        }
        markText(child);
        return [child];
      });
    };
    tree.children = tree.children?.map((child) => {
      if (child.type !== "element" || child.position?.start.offset == null || child.position.end.offset == null) return child;
      markText(child);
      return { type: "element", tagName: "section", properties: {}, position: child.position, children: [child] };
    }) ?? [];
  };
}

export function selectedPassage(root: HTMLElement, text: string): [number, number] | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  function offset(node: Node, index: number) {
    const span = node.parentElement?.closest<HTMLElement>("[data-source-start]");
    if (node.nodeType !== Node.TEXT_NODE || !span || !root.contains(span)) return null;
    const start = Number(span.dataset.sourceStart);
    return text.slice(start, Number(span.dataset.sourceEnd)) === node.textContent ? start + index : null;
  }
  const start = offset(range.startContainer, range.startOffset);
  const end = offset(range.endContainer, range.endOffset);
  return start !== null && end !== null && start < end ? [start, end] : null;
}
