import { describe, expect, it } from "vitest";
import { mediaKindOf } from "../../src/domain/version-media";

describe("the kind of file a work product delivers", () => {
  it("is a video when it holds a video, a picture when it holds only pictures, and none for neither", () => {
    expect(mediaKindOf([{ kind: "image" }, { kind: "video" }])).toBe("video");
    expect(mediaKindOf([{ kind: "image" }])).toBe("image");
    expect(mediaKindOf([{ kind: "document" }])).toBeNull();
  });
});
