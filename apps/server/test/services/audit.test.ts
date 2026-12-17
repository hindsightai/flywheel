import { describe, expect, it } from "vitest";
import { csvCell, csvRow } from "../../src/services/audit";
import { shapeOf } from "../../src/auth/agent-audit";

/**
 * The half of CSV quoting people miss.
 *
 * A cell beginning `=`, `+`, `-`, `@`, a tab or a carriage return is a *formula* to Excel, Numbers and
 * Sheets. `=HYPERLINK("http://evil","click")` in an export somebody opens is a working attack delivered by
 * the product's own download button, and quoting alone does not stop it — the quotes are stripped before the
 * formula is evaluated.
 */
describe("CSV cells", () => {
  it("defuses every character a spreadsheet treats as the start of a formula", () => {
    for (const dangerous of ["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"]) {
      expect(csvCell(dangerous), dangerous).toBe(`"'${dangerous.replace(/"/g, '""')}"`);
    }
  });

  it("defuses the real attack", () => {
    expect(csvCell('=HYPERLINK("http://evil","click")')).toBe(`"'=HYPERLINK(""http://evil"",""click"")"`);
  });

  it("quotes everything, so a comma or a newline in a value cannot add a column or a row", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });

  it("leaves ordinary text alone but still quoted", () => {
    expect(csvCell("Nora")).toBe('"Nora"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
    expect(csvCell(200)).toBe('"200"');
  });

  it("joins a row with commas between quoted cells", () => {
    expect(csvRow(["a", 1, null])).toBe('"a","1",""');
  });
});

/**
 * The action is stored as a shape so the table can be grouped and counted. An action string carrying an id
 * would make every row unique and the column useless for the question an auditor asks: what has this agent
 * been doing?
 */
describe("the shape of an action", () => {
  it("replaces every id with a placeholder and keeps the route", () => {
    expect(shapeOf("/api/v1/agents/me/tasks/019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f01/block")).toBe("/agents/me/tasks/{id}/block");
    expect(shapeOf("/api/v1/agents/me/tasks")).toBe("/agents/me/tasks");
  });

  it("does not mistake a word for an id", () => {
    expect(shapeOf("/api/v1/agents/me/approvals")).toBe("/agents/me/approvals");
    expect(shapeOf("/api/v1/agents/me/tools/slack_post/call")).toBe("/agents/me/tools/slack_post/call");
  });
});
