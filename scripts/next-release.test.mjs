import test from "node:test";
import assert from "node:assert/strict";
import { nextManifest } from "./next-release.mjs";

const version = "0.2.0-next.5";
const previous = { version: "0.2.0-next.3", flywheel: {} };
const first = { tag: "0226_base", when: 1 };
const second = { tag: "0227_change", when: 2 };
const build = (pkg, journal, sql) => nextManifest(version, ["A build."], pkg, journal, [first, second], () => sql);

test("the first published contract sets a floor, even after a failed build", () => {
  assert.equal(build(previous, [first], "-- contract: 0.2.0-next.3").flywheel.contractSince, version);
});
test("old contracts are not reclassified on subsequent builds", () => {
  const pkg = { ...previous, flywheel: { contractSince: "0.2.0-next.2" } };
  assert.equal(build(pkg, [first, second], "-- contract: 0.2.0-next.1").flywheel.contractSince, pkg.flywheel.contractSince);
  assert.equal(build(previous, [first], "create table t();").flywheel.contractSince, undefined);
});
test("refuse a missing channel, divergent ledger or invalid floor", () => {
  assert.throws(() => build(null, [first], ""));
  assert.throws(() => build(previous, [], ""));
  assert.throws(() => build(previous, [second], ""));
  assert.throws(() => build({ ...previous, flywheel: {contractSince:"oops"} }, [first], ""));
});
