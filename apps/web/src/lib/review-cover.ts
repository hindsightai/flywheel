interface CoverBlock {
  type: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/** Omit a copied revision or its substantial verbatim paragraphs in the cover only. */
export function omitRepeatedReviewParagraphs(material: string) {
  const pinned = material.trim().replaceAll("\r\n", "\n");
  const lines = "\n" + pinned + "\n";
  return () => (tree: { children: CoverBlock[] }, file: { value: unknown }) => {
    const cover = String(file.value);
    const copy = material.trim();
    const startOfCopy = copy ? cover.indexOf(copy) : -1;
    const endOfCopy = startOfCopy + copy.length;
    tree.children = tree.children.filter(block => {
      const start = block.position?.start.offset;
      const end = block.position?.end.offset;
      if (start === undefined || end === undefined) return true;
      const text = cover.slice(start, end).trim().replaceAll("\r\n", "\n");
      if (/[?？]/u.test(text)) return true;
      if (startOfCopy >= 0 && start >= startOfCopy && end <= endOfCopy) return false;
      // A shared short phrase can still be the author's decision request.
      return block.type !== "paragraph" || text.length < 80 || !lines.includes("\n" + text + "\n");
    });
  };
}
