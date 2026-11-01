import { z } from "@hono/zod-openapi";

export const IdParam = z.object({ id: z.uuid() });
export const SlugParam = z.object({ slug: z.string().min(1) });
export const CompanyIdParam = z.object({ companyId: z.uuid() });
export const CompanyScopedIdParam = z.object({ companyId: z.uuid(), id: z.uuid() });
export const CompanyScopedSlugParam = z.object({ companyId: z.uuid(), slug: z.string().min(1) });
export const CompanyScopedIdentifierParam = z.object({ companyId: z.uuid(), identifier: z.string().min(1) });
export const RevisionParam = z.object({ companyId: z.uuid(), id: z.uuid(), n: z.coerce.number().int().min(1) });

