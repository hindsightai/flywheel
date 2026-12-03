import { TeamCreate, TeamPatch } from "../../src/api/teams";

const ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

describe("TeamCreate", () => {
  it("takes a name and a slug, with no lead and nobody in it", () => {
    expect(TeamCreate.parse({ name: "Media Network", slug: "media-network" })).toEqual({
      name: "Media Network",
      slug: "media-network",
      leadAgentId: null,
      agentIds: [],
    });
    for (const bad of ["Media Network", "m", "media_network"]) expect(TeamCreate.safeParse({ name: "x", slug: bad }).success, bad).toBe(false);
  });
});

describe("TeamPatch", () => {
  it("refuses an empty patch and a malformed slug, and takes a well-formed slug", () => {
    expect(TeamPatch.safeParse({}).success).toBe(false);
    expect(TeamPatch.parse({ slug: "new-slug" })).toEqual({ slug: "new-slug" });
    for (const bad of ["New Slug", "n", "new--slug", "-new"]) expect(TeamPatch.safeParse({ slug: bad }).success, bad).toBe(false);
    expect(TeamPatch.parse({ agentIds: [ID] })).toEqual({ agentIds: [ID] });
  });
});
