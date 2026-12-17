import { PendingConnectCreate } from "../../src/api/connectors";

const returnPath = (path: string) => PendingConnectCreate.safeParse({ provider: "arcade", identity: "github", returnPath: path }).success;

describe("the return path of a pending connect", () => {
  it("accepts a path in this app", () => {
    expect(returnPath("/c/org/tasks/T-1")).toBe(true);
  });

  it("refuses a path that a browser reads as another host", () => {
    expect(returnPath("//x")).toBe(false);
    expect(returnPath("/\\x")).toBe(false);
    expect(returnPath("/\\evil.example/x")).toBe(false);
    expect(returnPath("/\t/x")).toBe(false);
    expect(returnPath("/\t/evil.example/x")).toBe(false);
  });

  it("refuses a full URL and a script URL", () => {
    expect(returnPath("https://x")).toBe(false);
    expect(returnPath("javascript:x")).toBe(false);
  });
});
