import { createHash } from "node:crypto";
import { isAlias, isMap, isNode, isScalar, parseDocument, visit } from "yaml";

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Remove only complete, explicitly mutable top-level YAML lines. Everything else stays byte-sensitive. */
function split(bytes: Buffer, allowed: Set<string>) {
  const text = bytes.toString("utf8");
  if (!Buffer.from(text).equals(bytes)) return null;
  const match = /^---\r?\n([\s\S]*?\r?\n)---(?:\r?\n|$)/.exec(text);
  if (!match || !text.slice(match[0].length).trim()) return null;
  const header = match[1]!;
  const doc = parseDocument(header, { logLevel: "silent" });
  if (doc.errors.length || doc.warnings.length || !isMap(doc.contents) || doc.contents.flow) return null;
  // A mutable anchor could indirectly change a protected field through an alias.
  let unsafe = false;
  visit(doc, {
    Node(_, node) {
      if (("anchor" in node && node.anchor) || node.tag || isAlias(node)) unsafe = true;
    },
  });
  if (unsafe) return null;

  const fields = new Map<string, string>();
  const lines = header.split("\n");
  const removed = new Set<number>();
  for (const { key, value } of doc.contents.items) {
    if (!isScalar(key) || typeof key.value !== "string" || !key.range || key.value === "<<") return null;
    if (!allowed.has(key.value)) continue;
    const start = key.range[0];
    const end = header.indexOf("\n", start);
    if ((start && header[start - 1] !== "\n") || !isNode(value) || !value.range || value.range[1] > end) return null;
    fields.set(key.value, header.slice(start, end));
    removed.add(header.slice(0, start).split("\n").length - 1);
  }
  const offset = text.indexOf("\n") + 1;
  const protectedText =
    text.slice(0, offset) + lines.filter((_, i) => !removed.has(i)).join("\n") + text.slice(offset + header.length);
  return { fields, protectedText };
}

export function publicationMatcher(body: string, mutableFrontMatter: readonly string[] = []) {
  const approved = Buffer.from(body);
  const approvedDigest = digest(approved);
  const allowed = new Set(mutableFrontMatter);
  const original = allowed.size ? split(approved, allowed) : null;
  return (deployed: Buffer) => {
    if (deployed.equals(approved)) return { digest: approvedDigest };
    if (!original) return null;
    const candidate = split(deployed, allowed);
    if (!candidate || candidate.protectedText !== original.protectedText) return null;
    const changedFields = [...allowed].filter((key) => candidate.fields.get(key) !== original.fields.get(key)).sort();
    if (!changedFields.length) return null;
    return { digest: digest(deployed), approvedDigest, changedFields };
  };
}
