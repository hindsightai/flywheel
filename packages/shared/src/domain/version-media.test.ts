import { describe, expect, it } from "vitest";
import { mediaKindOf, mediaOfVersion } from "./version-media";

/**
 * 2026-11-22, Short 6, MYORGA-801: the Editor recorded version 10 and uploaded no video after 23:04. The review page
 * showed version 10's text over the 23:04 video. A version shows only the media uploaded for it.
 */
describe("the media of one version", () => {
  const revisions = [
    { number: 3, createdAt: "2026-11-21T23:30:00.000Z" },
    { number: 1, createdAt: "2026-11-21T20:00:00.000Z" },
    { number: 2, createdAt: "2026-11-21T23:10:00.000Z" },
  ];
  const draft = { id: "draft", kind: "video", createdAt: "2026-11-21T21:00:00.000Z" };
  const final = { id: "final", kind: "video", createdAt: "2026-11-21T23:04:00.000Z" };
  const sheet = { id: "sheet", kind: "image", createdAt: "2026-11-21T23:40:00.000Z" };

  it("is none for a version with no upload of its own, and never an older video", () => {
    expect(mediaOfVersion(revisions, [sheet, final, draft], 3)).toBeNull();
  });

  it("is the newest video uploaded after the version before it and up to this version", () => {
    expect(mediaOfVersion(revisions, [sheet, final, draft], 2)?.id).toBe("final");
  });

  it("is the video of an older version when the person steps back to it", () => {
    const early = [...revisions, { number: 4, createdAt: "2026-11-22T01:00:00.000Z" }];
    const retake = { id: "retake", kind: "video", createdAt: "2026-11-21T20:30:00.000Z" };
    expect(mediaOfVersion(early, [final, draft, retake], 2)?.id).toBe("final");
    expect(mediaOfVersion([{ number: 1, createdAt: "2026-11-21T21:30:00.000Z" }, { number: 2, createdAt: "2026-11-21T23:10:00.000Z" }], [final, draft, retake], 1)?.id).toBe("draft");
  });

  it("counts a video uploaded after the newest version as that version's video", () => {
    const late = { id: "late", kind: "video", createdAt: "2026-11-21T23:45:00.000Z" };
    expect(mediaOfVersion(revisions, [late, sheet, final, draft], 3)?.id).toBe("late");
  });

  it("counts a picture for a work product that holds no video", () => {
    expect(mediaKindOf([sheet])).toBe("image");
    expect(mediaOfVersion(revisions, [sheet], 3)?.id).toBe("sheet");
  });

  it("has no kind and no media for a work product without a picture or a video", () => {
    expect(mediaKindOf([{ kind: "document" }])).toBeNull();
    expect(mediaOfVersion(revisions, [{ id: "doc", kind: "document", createdAt: "2026-11-21T23:45:00.000Z" }], 3)).toBeNull();
  });

  it("has no media for a version number the document does not have", () => {
    expect(mediaOfVersion(revisions, [final], 9)).toBeNull();
  });
});
