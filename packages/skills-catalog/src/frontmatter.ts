import { z } from "zod";

/**
 * The frontmatter at the top of a `SKILL.md`, and the validator that is its specification.
 *
 * `name` is the slug: lower case, dashes, the address in the URL and the key the prompt lists it under. The
 * rest is optional, and a skill that is only a name and a description is a complete skill. What is refused
 * is refused by field, with a sentence naming the field — a skill author gets "`name` must be lower-case
 * words joined by dashes", never a stack trace or a path into a Zod issue tree.
 */
export const SkillFrontmatter = z
  .object({
    name: z
      .string()
      .min(2)
      .max(64)
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "must be lower-case words joined by dashes"),
    description: z.string().trim().min(1, "must say what the skill is for").max(2000),
    version: z
      .string()
      .regex(/^\d+(?:\.\d+){0,2}$/, "must look like 1, 1.2 or 1.2.3")
      .optional(),
    inputs: z.array(z.object({ name: z.string().min(1).max(64), description: z.string().max(500).default(""), required: z.boolean().default(false) })).max(50).default([]),
    outputs: z.array(z.object({ name: z.string().min(1).max(64), description: z.string().max(500).default("") })).max(50).default([]),
    tags: z.array(z.string().min(1).max(40)).max(20).default([]),
    license: z.string().max(100).optional(),
    /** Other skills this one needs, by name. Resolved when the skill is given to an agent, not here. */
    requires: z.array(z.string().min(2).max(64)).max(20).default([]),
    /** Spec §6.5: `research` puts the result document of each done task on the skill into the library. */
    output: z.enum(["research"], { message: "must be research" }).optional(),
    /** Spec §8.4: `library` gives each task on the skill a list of related library documents. Plan Task F3 reads it. */
    reads: z.enum(["library"], { message: "must be library" }).optional(),
    /**
     * True in a shipped file: Hindsight OS gives the skill to every agent, and nobody deletes it or turns it off. The
     * server reads this flag from the shipped file only. The flag in a copy of an organization changes nothing.
     */
    builtIn: z.boolean({ message: "must be true or false" }).optional(),
    /**
     * True: the prompt of every run prints the body of the skill. For a built-in skill the server reads this flag
     * from the shipped file. For an organization's own skill it reads the flag from that skill's file.
     */
    always: z.boolean({ message: "must be true or false" }).optional(),
  })
  .strict();
export type SkillFrontmatter = z.infer<typeof SkillFrontmatter>;

export class FrontmatterError extends Error {
  constructor(
    public readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

/** The document, split: the frontmatter as parsed and the Markdown body under it. */
export interface ParsedSkill {
  frontmatter: SkillFrontmatter;
  body: string;
}

/**
 * The small YAML a frontmatter needs, and no more.
 *
 * Scalars, flat lists (`- item`), inline lists (`[a, b]`), and the `>` / `|` folded and literal block scalars
 * a description tends to use. Nested maps appear only inside `inputs`/`outputs` as `- name: x` entries. A
 * full YAML parser would accept anchors, tags and multi-document streams that no skill has ever needed and
 * that would be a surface nobody reviews.
 */
function parseYaml(text: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const lines = text.split("\n");
  let i = 0;
  const indentOf = (line: string) => line.length - line.trimStart().length;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "" || line.trim().startsWith("#")) {
      i += 1;
      continue;
    }
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):(?:\s*(.*))?$/);
    if (!match) throw new FrontmatterError("frontmatter", `line ${i + 1} is not "key: value"`);
    const key = match[1] as string;
    const rest = (match[2] ?? "").trim();
    i += 1;
    if (rest === ">" || rest === "|") {
      // A block scalar: every following line indented deeper than the key belongs to it.
      const parts: string[] = [];
      while (i < lines.length && ((lines[i] ?? "").trim() === "" || indentOf(lines[i] ?? "") > 0)) {
        parts.push((lines[i] ?? "").trim());
        i += 1;
      }
      out[key] = rest === ">" ? parts.join(" ").trim() : parts.join("\n").trim();
    } else if (rest === "") {
      // A list, or a list of small maps.
      const items: unknown[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith("- ")) {
        const itemLine = (lines[i] ?? "").trim().slice(2);
        const baseIndent = indentOf(lines[i] ?? "");
        i += 1;
        const kv = itemLine.match(/^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/);
        if (kv) {
          const entry: Record<string, unknown> = { [kv[1] as string]: scalar(kv[2] ?? "") };
          while (i < lines.length && indentOf(lines[i] ?? "") > baseIndent && !(lines[i] ?? "").trim().startsWith("- ")) {
            const sub = (lines[i] ?? "").trim().match(/^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/);
            if (!sub) throw new FrontmatterError(key, `line ${i + 1} is not "key: value"`);
            entry[sub[1] as string] = scalar(sub[2] ?? "");
            i += 1;
          }
          items.push(entry);
        } else {
          items.push(scalar(itemLine));
        }
      }
      out[key] = items;
    } else if (rest.startsWith("[") && rest.endsWith("]")) {
      out[key] = rest
        .slice(1, -1)
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0)
        .map(scalar);
    } else {
      out[key] = scalar(rest);
    }
  }
  return out;
}

function scalar(raw: string): unknown {
  const text = raw.trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) return text.slice(1, -1);
  if (text === "true") return true;
  if (text === "false") return false;
  return text;
}

/**
 * Split and validate a `SKILL.md`.
 *
 * The frontmatter is the block between the first two `---` lines, and it must be there: a skill file with
 * no name is not a skill. Every refusal names its field.
 */
export function parseSkillMarkdown(text: string): ParsedSkill {
  const normalised = text.replace(/\r\n/g, "\n");
  if (!normalised.startsWith("---\n")) throw new FrontmatterError("frontmatter", "SKILL.md must begin with a --- frontmatter block");
  const end = normalised.indexOf("\n---", 4);
  if (end === -1) throw new FrontmatterError("frontmatter", "the frontmatter block is never closed");
  const raw = parseYaml(normalised.slice(4, end));
  // The closing `---` line, then any blank lines before the body: the body starts at its first heading.
  const body = normalised.slice(end + 4).replace(/^[^\S\n]*\n*/, "");
  const result = SkillFrontmatter.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue?.path.map(String).join(".") || "frontmatter";
    const message = issue?.code === "unrecognized_keys" ? `unknown field ${(issue as { keys?: string[] }).keys?.join(", ")}` : (issue?.message ?? "invalid");
    throw new FrontmatterError(field, `\`${field}\` ${message}`);
  }
  return { frontmatter: result.data, body };
}

/** Rebuild a `SKILL.md` from its parts, for the studio's save path. */
export function renderSkillMarkdown(frontmatter: SkillFrontmatter, body: string): string {
  const lines = ["---", `name: ${frontmatter.name}`, `description: ${JSON.stringify(frontmatter.description)}`];
  if (frontmatter.version) lines.push(`version: ${JSON.stringify(frontmatter.version)}`);
  if (frontmatter.tags.length > 0) lines.push(`tags: [${frontmatter.tags.join(", ")}]`);
  if (frontmatter.license) lines.push(`license: ${JSON.stringify(frontmatter.license)}`);
  if (frontmatter.requires.length > 0) lines.push(`requires: [${frontmatter.requires.join(", ")}]`);
  if (frontmatter.output) lines.push(`output: ${frontmatter.output}`);
  if (frontmatter.reads) lines.push(`reads: ${frontmatter.reads}`);
  if (frontmatter.builtIn) lines.push("builtIn: true");
  if (frontmatter.always) lines.push("always: true");
  for (const [key, list] of [["inputs", frontmatter.inputs] as const, ["outputs", frontmatter.outputs] as const]) {
    if (list.length === 0) continue;
    lines.push(`${key}:`);
    for (const item of list) {
      lines.push(`  - name: ${item.name}`);
      if (item.description) lines.push(`    description: ${JSON.stringify(item.description)}`);
      if ("required" in item && item.required) lines.push(`    required: true`);
    }
  }
  lines.push("---", "", body.trimEnd(), "");
  return lines.join("\n");
}
