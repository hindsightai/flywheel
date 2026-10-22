#!/usr/bin/env node
// `create-hindsight-plugin <vendor.name> [directory]` — one command, one plugin that installs and shows a page.
import { resolve } from "node:path";
import { scaffold } from "./index.ts";

const [id, dir] = process.argv.slice(2);
if (!id) {
  console.error("usage: create-hindsight-plugin <vendor.name> [directory]");
  process.exit(2);
}
const target = resolve(dir ?? id.split(".")[1] ?? id);
const written = scaffold({ id, displayName: (id.split(".")[1] ?? id).replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase()), dir: target });
console.log(`Created ${written.length} files in ${target}`);
