import { describe, expect, it } from "vitest";
import { shippedSkills, solutionSkills } from "../src/catalog";

const video = solutionSkills("run-a-youtube-channel");
const channel = video.find(skill => skill.slug === "working-on-the-youtube-channel")!;
const producer = channel.files.find(file => file.path.endsWith("role-producer.md"))!.body;
const stages = channel.files.find(file => file.path.endsWith("stages-of-a-video.md"))!.body;
const lead = shippedSkills().find(skill => skill.slug === "reviewing-a-completed-work-product")!.files[0]!.body;

describe("the lead's decisions at closure", () => {
  it("traces a costly workaround to the assignment that repeated it and tests the fix", () => {
    expect(lead).toContain("Find the first event that changed the outcome");
    expect(lead).toContain("Check where later assignments copied the workaround");
    expect(lead).toContain("which useful behavior it preserves");
    expect(lead).toContain("Name a later observation");
    const feedback = shippedSkills().find(skill => skill.slug === "changing-how-the-team-works")!.files[0]!.body;
    expect(feedback).toContain("Make the requested one-off edit");
    expect(feedback).toContain("Correct the source the next agent will follow");
  });

  it("Toll Roads distinguishes the Producer's 247-word choice from the boss approving both versions", () => {
    expect(producer).toContain("Identify who selected the revision");
    expect(producer).toContain("whether the Reviewer separately required another render");
    const script = video.find(skill => skill.slug === "writing-and-reviewing-a-video-script")!.files[0]!.body;
    const build = video.find(skill => skill.slug === "designing-and-animating-a-video")!.files.find(file => file.path === "building-the-video.md")!.body;
    expect(script).toContain("Reuse the open Producer script review");
    expect(script).toContain("replace the pending request in the same conversation");
    expect(script).toContain("Name the exact script revision");
    expect(build).toContain("If two approved cards differ, pause recording");
    expect(build).toContain("Resume only when the Producer links that revision in the handoff");
    expect(build).toContain("New wording follows the normal approval policy");
  });

  it("frozen fish links the saved topic-test revision and credits the Producer's broader rule", () => {
    expect(producer).toContain("Explain why the previous test passed and who extended it");
    expect(producer).toContain("Link that revision once");
    expect(lead).toContain("Leave the edit in place");
  });

  it("stock exchange needs a local receipt after the fact check correctly stops the video", () => {
    expect(producer).toContain("the team stops before scripting, verify that the check worked");
    expect(producer).toContain("Complete with `no_finding`");
  });

  it("shipping container keeps engineering ownership of a concurrent render failure", () => {
    expect(producer).toContain("check both runs and the resulting file");
    expect(producer).toContain("Link the engineering follow-up and its owner");
    expect(lead).toContain("A proposal, an edit and evidence that the edit helped are different facts");
  });

  it("keeps screened pitches separate from a script abandoned after drafting", () => {
    expect(stages).toContain("Keep screened-out pitches on the ranked list");
    expect(stages).toContain("create the video before drafting");
    expect(stages).toContain("the stage owner or Producer uses `stop_work_product` with the reason");
  });
});
