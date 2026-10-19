#!/usr/bin/env node
// Launched by the coding-agent CLI as an MCP stdio server. tsx registers the TypeScript loader relative to this
// file, so it works from any cwd without a build step (tsx 4.23 `tsx/esm/api` register()).
import { register } from "tsx/esm/api";
register();
await import("../src/stdio.ts");
