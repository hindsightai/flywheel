import { linkifyIdentifiers } from "./linkify-identifiers";

/** The mdast shapes this walks, as react-markdown hands them over. */
const text = (value: string) => ({ type: "text", value });
const para = (...children: unknown[]) => ({ type: "paragraph", children });
const run = (tree: unknown, caseKeys: string[] = []) => {
  (linkifyIdentifiers("acme", caseKeys)() as (t: unknown) => void)(tree);
  return tree as { children: { type: string; value?: string; url?: string; children?: { value: string }[] }[] };
};

describe("linkifyIdentifiers", () => {
  /** The Boss: "references to issues aren't linked so the site navigation is completely broken." */
  it("turns an identifier in prose into a link to that task, keeping the words either side", () => {
    const tree = run(para(text("this is blocked by TIDEWA-87 until Friday")));
    const [before, link, after] = tree.children;
    expect(before).toMatchObject({ type: "text", value: "this is blocked by " });
    expect(link).toMatchObject({ type: "link", url: "/c/acme/tasks/TIDEWA-87" });
    expect(link?.children?.[0]?.value).toBe("TIDEWA-87");
    expect(after).toMatchObject({ type: "text", value: " until Friday" });
  });

  it("links every one in a line", () => {
    const tree = run(para(text("ACME-1 blocks ACME-2 and ACME-30")));
    expect(tree.children.filter((n) => n.type === "link").map((n) => n.url)).toEqual(["/c/acme/tasks/ACME-1", "/c/acme/tasks/ACME-2", "/c/acme/tasks/ACME-30"]);
  });

  /**
   * An identifier inside backticks is being shown, not referred to, and a link somebody wrote already goes
   * where they chose. Neither is ours to rewrite.
   */
  it("leaves code and existing links alone", () => {
    const tree = run(para({ type: "inlineCode", value: "ACME-1" }, { type: "link", url: "https://example.com", children: [text("ACME-2")] }));
    expect(tree.children.map((n) => n.type)).toEqual(["inlineCode", "link"]);
    expect(tree.children[1]?.url).toBe("https://example.com");
  });

  /** A word that merely contains the shape is not a reference: the cost of a wrong link is a wrong page. */
  it("does not match inside a longer word, a lowercase key, or a version", () => {
    for (const value of ["xACME-1", "ACME-1x", "acme-1", "ACME-01", "UTF-8-bit", "A-1"]) {
      const tree = run(para(text(value)));
      expect(tree.children.every((n) => n.type !== "link")).toBe(true);
    }
  });

  it("matches a bare identifier and one in a sentence's punctuation", () => {
    expect(run(para(text("ACME-7"))).children[0]).toMatchObject({ type: "link", url: "/c/acme/tasks/ACME-7" });
    expect(run(para(text("see (ACME-7)."))).children.some((n) => n.type === "link")).toBe(true);
  });

  it("walks into nested nodes, so a list item or a table cell links too", () => {
    const tree = run({ type: "root", children: [{ type: "list", children: [{ type: "listItem", children: [para(text("blocked by ACME-9"))] }] }] });
    const item = (tree.children[0] as unknown as { children: { children: { children: { type: string; url?: string }[] }[] }[] }).children[0];
    expect(item?.children[0]?.children.some((n) => n.type === "link" && n.url === "/c/acme/tasks/ACME-9")).toBe(true);
  });

  it("leaves a line with nothing to link exactly as it was", () => {
    const tree = run(para(text("nothing to see here")));
    expect(tree.children).toEqual([{ type: "text", value: "nothing to see here" }]);
  });

  it("links CASE-7 to the work item and MEMORY-7 to the task", () => {
    const links = run(para(text("CASE-7 is blocked by MEMORY-7"))).children.filter((n) => n.type === "link");
    expect(links.map((n) => n.url)).toEqual(["/c/acme/cases/CASE-7", "/c/acme/tasks/MEMORY-7"]);
  });

  it("links an identifier with a pipeline key from caseKeys to the work item", () => {
    const links = run(para(text("SUP-3 and BATTLECARDS-12 and BATTLE-CARDS-2 wait on ACME-4")), ["sup", "battlecards", "battle-cards"]).children.filter((n) => n.type === "link");
    expect(links.map((n) => n.url)).toEqual(["/c/acme/cases/SUP-3", "/c/acme/cases/BATTLECARDS-12", "/c/acme/cases/BATTLE-CARDS-2", "/c/acme/tasks/ACME-4"]);
    expect(links[2]?.children?.[0]?.value).toBe("BATTLE-CARDS-2");
  });

  it("links SUP-3 to the task when no pipeline has the key SUP", () => {
    expect(run(para(text("SUP-3"))).children[0]).toMatchObject({ type: "link", url: "/c/acme/tasks/SUP-3" });
  });
});
