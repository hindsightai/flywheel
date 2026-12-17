import { detailParam, operatorDetail } from "../../src/runtime/detail";

describe("operatorDetail", () => {
  it("pulls the human message out of the provider record codex wraps its errors in", () => {
    const raw = '{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The \'gpt-5.5\' model is not supported when using Codex with a ChatGPT account."}}';
    expect(operatorDetail(raw)).toBe("The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account");
  });

  it("drops machine output so no sentence can quote it: a record with no message, a bare failure code, a blob, a stack trace's tail", () => {
    expect(operatorDetail('{"type":"error","status":400}')).toBeNull();
    expect(operatorDetail("adapter_failed")).toBeNull();
    expect(operatorDetail("ECONNRESET")).toBeNull();
    expect(operatorDetail(`{"records":[${"1,".repeat(300)}1]}`)).toBeNull();
    expect(operatorDetail("x".repeat(260))).toBeNull();
    expect(operatorDetail('spawn failed: {"errno":-2,"code":"ENOENT"}')).toBeNull();
    expect(operatorDetail("   ")).toBeNull();
    expect(operatorDetail(null)).toBeNull();
    expect(operatorDetail(undefined)).toBeNull();
  });

  it("keeps a plain line, as one line, with no trailing stop (the sentence supplies its own)", () => {
    expect(operatorDetail("codex exited before completing the turn.")).toBe("codex exited before completing the turn");
    expect(operatorDetail("No conversation found with session ID: sess-1\n  at resume (cli.js:1)")).toBe("No conversation found with session ID: sess-1");
    expect(operatorDetail("Command not found: codex")).toBe("Command not found: codex");
  });

  it("detailParam leaves the placeholder unset when nothing readable can be extracted", () => {
    expect(detailParam("The model is not supported")).toEqual({ detail: "The model is not supported" });
    expect(detailParam('{"status":400}')).toEqual({});
  });
});
