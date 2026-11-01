import { Company, HealthResponse } from "@hindsight-os/shared";
import { apiError, failingFetch, mockFetch } from "@/test/mock-fetch";
import { company, health } from "@/test/fixtures";
import { ApiClientError, apiFetch, fieldErrors, isApiError } from "./client";

describe("apiFetch", () => {
  it("requests /api/v1 same-origin and parses the body with the schema", async () => {
    const calls = mockFetch([{ path: "/api/v1/health", body: health() }]);
    const result = await apiFetch("/health", { schema: HealthResponse });
    expect(result.hindsight.ok).toBe(true);
    expect(calls[0]).toMatchObject({ method: "GET", url: "/api/v1/health" });
  });

  it("sends JSON bodies with a content-type header", async () => {
    const calls = mockFetch([{ method: "POST", path: "/api/v1/companies", body: company() }]);
    await apiFetch("/companies", { method: "POST", body: { name: "Acme", slug: "acme" }, schema: Company });
    expect(calls[0]?.body).toEqual({ name: "Acme", slug: "acme" });
    const init = (global.fetch as jest.Mock).mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toEqual({ "content-type": "application/json" });
  });

  it("resolves with undefined for a 204", async () => {
    mockFetch([{ method: "DELETE", path: "/api/v1/companies/1?deleteBank=false" }]);
    await expect(apiFetch("/companies/1?deleteBank=false", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("maps the server error shape to ApiClientError with code, requestId, and details", async () => {
    mockFetch([{ method: "POST", path: "/api/v1/companies", status: 400, body: apiError("validation_failed", "Request validation failed", { fields: [{ path: "slug", message: "Use lowercase letters" }] }) }]);
    const err = await apiFetch("/companies", { method: "POST", body: {}, schema: Company }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    const e = err as ApiClientError;
    expect(e.code).toBe("validation_failed");
    expect(e.status).toBe(400);
    expect(e.message).toBe("Request validation failed");
    expect(e.requestId).toBe("req-test");
    expect(fieldErrors(e)).toEqual({ slug: "Use lowercase letters" });
  });

  it("keeps the server message for not_found and hindsight_unavailable", async () => {
    mockFetch([
      { path: "/api/v1/companies/by-slug/nope", status: 404, body: apiError("not_found", "Company not found") },
      { path: "/api/v1/companies/1/memory", status: 502, body: apiError("hindsight_unavailable", "Hindsight unreachable: connect ECONNREFUSED", { operation: "getBankStats", bankId: "hos-acme" }) },
    ]);
    const notFound = await apiFetch("/companies/by-slug/nope", { schema: Company }).catch((e: unknown) => e);
    expect(isApiError(notFound, "not_found")).toBe(true);
    const down = (await apiFetch("/companies/1/memory", { schema: Company }).catch((e: unknown) => e)) as ApiClientError;
    expect(down.code).toBe("hindsight_unavailable");
    expect(down.details).toEqual({ operation: "getBankStats", bankId: "hos-acme" });
  });

  /** Run six: the server refuses a send-out from the wrong stage, and the person reads the server's sentence. */
  it("keeps the server's sentence for a send-out from a stage that does not finish the work", async () => {
    const sentence = "This task is in Drafting. It goes out from Published only. Move it on through the stages first.";
    mockFetch([{ method: "PATCH", path: "/api/v1/companies/1/tasks/2", status: 409, body: apiError("not_a_finishing_stage", sentence, { stage: "Drafting" }) }]);
    const err = (await apiFetch("/companies/1/tasks/2", { method: "PATCH", body: {}, schema: Company }).catch((e: unknown) => e)) as ApiClientError;
    expect(err.code).toBe("not_a_finishing_stage");
    expect(err.message).toBe(sentence);
  });

  it("keeps the server's sentence for a code the shared list does not name, with the status's general code", async () => {
    mockFetch([{ method: "POST", path: "/api/v1/companies/1/tasks", status: 409, body: apiError("a_code_from_later", "The task already has a card of this kind.") }]);
    const err = (await apiFetch("/companies/1/tasks", { method: "POST", body: {}, schema: Company }).catch((e: unknown) => e)) as ApiClientError;
    expect(err.code).toBe("conflict");
    expect(err.status).toBe(409);
    expect(err.message).toBe("The task already has a card of this kind.");
  });

  it("maps a non-JSON failure to unexpected_response with the status", async () => {
    mockFetch([{ path: "/api/v1/health", status: 500 }]);
    const err = (await apiFetch("/health", { schema: HealthResponse }).catch((e: unknown) => e)) as ApiClientError;
    expect(err.code).toBe("unexpected_response");
    expect(err.status).toBe(500);
  });

  it("maps a rejected fetch to network", async () => {
    failingFetch();
    const err = (await apiFetch("/health", { schema: HealthResponse }).catch((e: unknown) => e)) as ApiClientError;
    expect(err.code).toBe("network");
    expect(err.status).toBe(0);
  });

  it("maps a body that fails the schema to unexpected_response", async () => {
    mockFetch([{ path: "/api/v1/health", body: { status: "ok" } }]);
    const err = (await apiFetch("/health", { schema: HealthResponse }).catch((e: unknown) => e)) as ApiClientError;
    expect(err.code).toBe("unexpected_response");
    expect(err.status).toBe(200);
  });

  it("fieldErrors is empty for anything but validation_failed", () => {
    expect(fieldErrors(new Error("x"))).toEqual({});
    expect(fieldErrors(new ApiClientError({ code: "not_found", status: 404, message: "no" }))).toEqual({});
  });
});
