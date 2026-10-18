import { test } from "node:test";
import assert from "node:assert/strict";
import { findViolations } from "./check-design-tokens.mjs";

test("flags raw hex, font-bold, border-gray, palette colors, and emoji in tsx", () => {
  const src = [
    'const a = "bg-[#0074d9]";',
    'const b = "font-bold";',
    'const c = "border-gray-200";',
    'const d = "text-zinc-400 bg-red-500";',
    'const e = "🚀 Launch";',
    'const ok = "bg-primary-gradient text-muted-foreground border-border font-semibold";',
  ].join("\n");
  const v = findViolations("x.tsx", src);
  const rules = v.map((x) => x.rule).sort();
  assert.deepEqual(rules, ["emoji", "font-bold", "gray-border", "palette-color", "palette-color", "raw-hex"].sort());
  assert.equal(v.find((x) => x.rule === "raw-hex").line, 1);
});

test("allows the chart palette hexes and tokens.css", () => {
  assert.equal(findViolations("tokens.css", "--x: #ff0000;").length, 0);
  assert.equal(findViolations("chart.tsx", 'const s = "bg-[#2C82F5]"; // chart-world').length, 0);
});
