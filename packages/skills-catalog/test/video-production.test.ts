import { expect, it } from "vitest";
import { compilePackage } from "@hindsightai/shared";
import { assignmentPackage, shippedPackage } from "../src/shipped-packages";

it("gives a single Producer local production and retains the approved external release path", () => {
  const trial = shippedPackage("pilot/video-production");
  expect(trial).toBeDefined();
  expect(assignmentPackage("run-a-youtube-channel")).toBe(trial);
  expect(assignmentPackage("hindsight/run-a-youtube-channel")).toBe(trial);
  const pinned = "hindsight/run-a-youtube-channel@1.0.3";
  expect(assignmentPackage(pinned)).toBe(shippedPackage(pinned));
  const { solution: team, skills } = compilePackage(trial!);
  const stable = compilePackage(shippedPackage("run-a-youtube-channel")!).solution;
  expect(team.roles).toMatchObject([{ key: "producer", lead: true, codeAccess: true, canHire: false }]);
  expect(team.gettingStarted).toEqual([]);
  expect(team.steps.map(step => step.ownerRole)).toEqual(["producer", "producer"]);
  expect(team.steps[0]?.review).toEqual(stable.steps.find(step => step.key === "build")?.review);
  expect(team.finalEvidence).toEqual(stable.finalEvidence);
  expect(team.rules).toEqual(stable.rules);
  expect(team.reports).toEqual(stable.reports);
  expect(team.dashboard).toMatchObject({ sections: [expect.objectContaining({ widgetIds: ["cuts"] }), expect.anything(), expect.anything()] });
  if (team.dashboard?.kind === "sections") {
    expect(team.dashboard.widgets).toContainEqual(expect.objectContaining({ id: "cuts", typeKey: "result", view: "cards" }));
  }
  expect(team.routines.every(routine => routine.ownerRole === "producer")).toBe(true);
  expect(Object.values(skills).map(skill => skill.files[0]!.body).join("\n")).toContain("save_work_product");
});
