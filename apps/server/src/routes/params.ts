import { z } from "@hono/zod-openapi";

export const IdParam = z.object({ id: z.uuid() });
export const SlugParam = z.object({ slug: z.string().min(1) });
export const CompanyIdParam = z.object({ companyId: z.uuid() });
export const CompanyScopedIdParam = z.object({ companyId: z.uuid(), id: z.uuid() });
export const CompanyScopedSlugParam = z.object({ companyId: z.uuid(), slug: z.string().min(1) });
export const CompanyScopedIdentifierParam = z.object({ companyId: z.uuid(), identifier: z.string().min(1) });
export const RevisionParam = z.object({ companyId: z.uuid(), id: z.uuid(), n: z.coerce.number().int().min(1) });

/**
 * A work item's identifier, such as `CASE-7` or `SUP-1`. The prefix is the pipeline key in upper case, or `CASE`.
 * A pipeline key is a slug, so the prefix may hold digits and single hyphens. Lower case is not an identifier.
 */
export const CASE_IDENTIFIER = /^[A-Z0-9]+(?:-[A-Z0-9]+)*-[1-9][0-9]*$/;
export const CaseIdentifier = z.string().regex(CASE_IDENTIFIER);
/** A work item slot: its id or its identifier. The service turns an identifier into the id. */
export const CompanyScopedCaseParam = z.object({ companyId: z.uuid(), id: z.union([z.uuid(), CaseIdentifier]) });
