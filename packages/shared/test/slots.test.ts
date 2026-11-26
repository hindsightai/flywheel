import { describe, expect, it } from "vitest";
import { InstanceInfo, missingSlotMethods, SLOT_NAMES } from "../src/slots";

describe("slots", () => {
  it("names the five slots", () => {
    expect([...SLOT_NAMES]).toEqual(["IDENTITY", "TENANCY", "USAGE", "MEMORY", "HTTP"]);
  });

  it("finds no missing method on an object that has every method of its slot", () => {
    expect(missingSlotMethods("USAGE", { beforeRun: () => undefined, afterRun: () => undefined })).toEqual([]);
  });

  it("names each method that an object does not have", () => {
    expect(missingSlotMethods("TENANCY", { organizations: () => undefined })).toEqual(["role", "mayCreate"]);
  });

  it("treats a value that is not an object as missing every method", () => {
    expect(missingSlotMethods("IDENTITY", "a string")).toEqual(["identify"]);
    expect(missingSlotMethods("MEMORY", null)).toEqual(["forOrganization"]);
  });

  it("reads the instance answer with every provided screen off", () => {
    const info = InstanceInfo.parse({ provides: { signIn: false, organizationSwitch: false, members: false, billing: false }, version: "0.1.0", update: null, updated: null, releaseCheck: null });
    expect(info.provides.billing).toBe(false);
  });
});
