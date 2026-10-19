import type { TestContext } from "./harness";

export const UNKNOWN_ID = "019a0f6e-3c8b-7d2a-9f3e-5b1c2d3e4f50";

/** POST and parse; a non-201 throws so a broken fixture fails at the call site, not three assertions later. */
async function created(ctx: TestContext, path: string, body: unknown) {
  const res = await ctx.request("POST", path, body);
  if (res.status !== 201) throw new Error(`POST ${path} failed with ${res.status}: ${await res.text()}`);
  return res.json();
}

export const createCompany = (ctx: TestContext, body: Record<string, unknown> = { name: "Acme", slug: "acme" }) => created(ctx, "/api/v1/companies", body);
export const hireAgent = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/agents`, body);
export const createGoal = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/goals`, body);
export const createProject = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/projects`, body);
export const createTask = (ctx: TestContext, companyId: string, body: Record<string, unknown>) => created(ctx, `/api/v1/companies/${companyId}/tasks`, body);
