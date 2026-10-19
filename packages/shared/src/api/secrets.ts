import { z } from "zod";

/** Environment-variable style, because that is what an adapter puts in a child's environment. */
export const SecretKey = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/, "Use an environment-variable style key, e.g. ANTHROPIC_API_KEY");
export type SecretKey = z.infer<typeof SecretKey>;
export const SecretValue = z.string().min(1).max(16384);

/** What a listing may say about a stored secret: that it exists, and when it changed. Never the value. */
export const CompanySecretSummary = z.object({ key: SecretKey, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() }).meta({ id: "CompanySecretSummary" });
export type CompanySecretSummary = z.infer<typeof CompanySecretSummary>;
export const CompanySecretList = z.object({ items: z.array(CompanySecretSummary) }).meta({ id: "CompanySecretList" });
export type CompanySecretList = z.infer<typeof CompanySecretList>;
export const CompanySecretPut = z.object({ value: SecretValue }).meta({ id: "CompanySecretPut" });
export type CompanySecretPut = z.infer<typeof CompanySecretPut>;
