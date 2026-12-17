/** One part of the plan: the text under one heading, or the text before the first one. */
export interface PlanSection {
  heading: string | null;
  text: string;
}

/**
 * The plan body, cut at its section headings. A lead writes them at any level from 2 to 6. The shallowest level
 * in the body cuts the sections, so a deeper heading stays inside its section.
 *
 * The `#` title line is dropped, because the page already has that heading. A body with no `##` heading is one
 * section with no heading.
 */
export function planSections(body: string): PlanSection[] {
  const lines = body.split("\n");
  // The shallowest heading below the title cuts the sections. A deeper heading stays inside its section.
  const level = Math.min(7, ...lines.map((line) => /^(#{2,6})\s/.exec(line)?.[1]?.length ?? 7));
  const sections: PlanSection[] = [{ heading: null, text: "" }];
  for (const line of lines) {
    const heading = new RegExp(`^#{${level}}\\s+(.+?)\\s*#*\\s*$`).exec(line);
    if (heading) sections.push({ heading: heading[1]!, text: "" });
    else if (/^#\s/.test(line) && sections.length === 1 && sections[0]!.text.trim() === "") continue;
    else sections[sections.length - 1]!.text += `${line}\n`;
  }
  return sections.filter((section) => section.heading !== null || section.text.trim() !== "").map((section) => ({ ...section, text: section.text.trim() }));
}
