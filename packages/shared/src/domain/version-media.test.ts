import { describe, expect, it } from "vitest";
import { claimedHash, mediaKindOf, mediaOfVersion, shortHash } from "./version-media";

/**
 * 2026-11-22, Short 6, MYORGA-801: the Editor recorded version 10 and uploaded no video for it. The review page
 * played the older video under version 10 and said nothing. A version shows the newest video recorded before the
 * next version, and the page compares its hash with the hash the work product names.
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

  it("carries the newest video forward to a version with no upload of its own", () => {
    expect(mediaOfVersion(revisions, [sheet, final, draft], 3)?.id).toBe("final");
  });

  it("is none for a version recorded before any video", () => {
    const late = { id: "late", kind: "video", createdAt: "2026-11-21T23:20:00.000Z" };
    expect(mediaOfVersion(revisions, [late], 1)).toBeNull();
    expect(mediaOfVersion(revisions, [late], 2)?.id).toBe("late");
  });

  it("is the newest video uploaded before the next version, when the person steps back", () => {
    const later = { id: "later", kind: "video", createdAt: "2026-11-21T23:20:00.000Z" };
    expect(mediaOfVersion(revisions, [later, final, draft], 2)?.id).toBe("later");
    expect(mediaOfVersion([...revisions, { number: 4, createdAt: "2026-11-22T01:00:00.000Z" }], [{ id: "v4", kind: "video", createdAt: "2026-11-22T00:30:00.000Z" }, later, final], 3)?.id).toBe("v4");
  });

  it("takes a picture for a work product that holds no video", () => {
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

describe("the hash a work product names", () => {
  it("reads the first word of the field in lower case, and null for an empty field", () => {
    expect(claimedHash({ sha256: " 84BF8652AA  final.mp4" })).toBe("84bf8652aa");
    expect(claimedHash({ sha256: "" })).toBeNull();
    expect(claimedHash({})).toBeNull();
    expect(claimedHash({ sha256: 42 })).toBeNull();
  });

  it("shortens a hash to its first 8 characters", () => {
    expect(shortHash("84bf8652aa119804")).toBe("84bf8652");
  });
});
