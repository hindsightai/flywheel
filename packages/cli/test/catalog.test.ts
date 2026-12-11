import { strict as assert } from "node:assert";
import { test } from "node:test";
import { catalogRequest } from "../src/commands/catalog";

test("preview includes explicit choices, disabled components and per-component targets", () => {
  assert.deepEqual(catalogRequest("preview", "demo/studio", {
    organization: "org", choice: ["renderer=blender"], component: ["voice=false"], target: ["blender=worker"],
  }), { releaseId: "demo/studio", companyId: "org", selection: {choices: {renderer: "blender"}, components: {voice: false}}, targets: {blender: "worker"} });
});
test("apply requires the digest shown to the user and a replayable key", () => {
  assert.throws(() => catalogRequest("apply", "demo/studio", {}), /digest/);
  assert.throws(() => catalogRequest("apply", "demo/studio", {digest: "abc"}), /request-key/);
});
test("invalid booleans and repeated decisions fail before connecting", () => {
  assert.throws(() => catalogRequest("preview", "pkg", {component: ["voice=no"]}), /true or false/);
  assert.throws(() => catalogRequest("preview", "pkg", {choice: ["renderer=a", "renderer=b"]}), /Duplicate/);
});
test("apply passes the goal and setup answers for a custom team", () => {
  const body = catalogRequest("apply", "demo/support", {digest:"a",requestKey:"replay",want:"Answer tickets", answer:["language=Spanish"]});
  assert.deepEqual("input" in body && body.input, {want:"Answer tickets",answers:{language:"Spanish"}});
});
