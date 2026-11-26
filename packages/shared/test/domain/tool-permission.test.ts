import { describe, expect, it } from "vitest";
import { HOSTED_BROWSER_TOOL_NAMES, LOCAL_BROWSER_TOOL_NAMES } from "../../src/domain/browsers";
import { slugParts } from "../../src/domain/composio-slugs";
import { BUILTIN_DEFAULTS, defaultToolPermission, strictest, toolEffect } from "../../src/domain/tool-permission";

const toolkits = [
  { prefix: "GMAIL_", name: "Gmail" },
  { prefix: "YOUTUBE_", name: "YouTube" },
];

describe("toolEffect", () => {
  it("reads a delete from the annotation", () => {
    expect(toolEffect({ name: "anything", annotations: { destructiveHint: true } })).toBe("delete");
  });
  it("reads a delete from a stored destructive label when no annotations are stored", () => {
    expect(toolEffect({ name: "overwrite_sheet", annotations: null, storedRisk: "destructive" })).toBe("delete");
  });
  it("reads a delete, a spend and a publish from the verb", () => {
    expect(toolEffect({ name: "delete_file" })).toBe("delete");
    expect(toolEffect({ name: "cancel_subscription" })).toBe("delete");
    expect(toolEffect({ name: "purchase_credits" })).toBe("spend");
    expect(toolEffect({ name: "publish_post" })).toBe("publish");
  });
  it("reads a Composio slug by the verb after its toolkit", () => {
    expect(toolEffect({ name: "GMAIL_DELETE_MESSAGE", composioSlug: true, toolkits })).toBe("delete");
    expect(toolEffect({ name: "YOUTUBE_UPLOAD_VIDEO", composioSlug: true, toolkits })).toBe("publish");
    expect(toolEffect({ name: "GMAIL_FETCH_EMAILS", composioSlug: true, toolkits })).toBe("other");
  });
  it("reads any word of a Composio slug of a toolkit it does not know", () => {
    expect(toolEffect({ name: "ACME_DELETE_ROW", composioSlug: true, toolkits })).toBe("delete");
    expect(toolEffect({ name: "ACME_LIST_ROWS", composioSlug: true, toolkits })).toBe("other");
  });
  it("treats a name with no known verb as other", () => {
    expect(toolEffect({ name: "update_page" })).toBe("other");
  });
});

describe("defaultToolPermission", () => {
  it("allows every tool of a connection, a delete, a spend and a publish included", () => {
    for (const name of ["update_page", "delete_file", "purchase_credits", "publish_post"]) {
      expect(defaultToolPermission({ provider: null, applicationKey: "acme", toolName: name, annotations: { destructiveHint: true } })).toBe("allow");
    }
  });
  it("takes the default written by hand for a built-in browser tool", () => {
    expect(defaultToolPermission({ provider: "self_hosted", applicationKey: "hindsight_browser", toolName: "browser_end", storedRisk: "destructive" })).toBe("allow");
  });
  it("allows each of Composio's own tools, though Composio marks some destructive", () => {
    for (const toolName of ["COMPOSIO_REMOTE_BASH_TOOL", "COMPOSIO_REMOTE_WORKBENCH", "COMPOSIO_MANAGE_SKILL", "COMPOSIO_MANAGE_CONNECTIONS"]) {
      expect(defaultToolPermission({ provider: null, applicationKey: "composio", toolName, annotations: { destructiveHint: true }, storedRisk: "destructive" })).toBe("allow");
    }
  });
  it("has a default written by hand for every tool of each browser", () => {
    for (const name of LOCAL_BROWSER_TOOL_NAMES) expect(BUILTIN_DEFAULTS.self_hosted[name]).toBeDefined();
    for (const name of HOSTED_BROWSER_TOOL_NAMES) expect(BUILTIN_DEFAULTS.browser_use_cloud[name]).toBeDefined();
    expect(Object.keys(BUILTIN_DEFAULTS.self_hosted).sort()).toEqual([...LOCAL_BROWSER_TOOL_NAMES].sort());
    expect(Object.keys(BUILTIN_DEFAULTS.browser_use_cloud).sort()).toEqual([...HOSTED_BROWSER_TOOL_NAMES].sort());
  });
});

describe("strictest", () => {
  it("orders off, then ask, then allow", () => {
    expect(strictest(["allow", "ask"])).toBe("ask");
    expect(strictest(["ask", "off", "allow"])).toBe("off");
    expect(strictest(["allow"])).toBe("allow");
  });
});

describe("slugParts", () => {
  it("splits a slug into its toolkit's name and its words", () => {
    expect(slugParts("gmail_delete_message", toolkits)).toEqual({ toolkit: "Gmail", words: ["DELETE", "MESSAGE"] });
  });
  it("gives null for a slug of no known toolkit or with no words", () => {
    expect(slugParts("ACME_DELETE_ROW", toolkits)).toBeNull();
    expect(slugParts("GMAIL_", toolkits)).toBeNull();
  });
});
