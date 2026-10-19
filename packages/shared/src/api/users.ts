import { z } from "zod";
import { Id, Slug } from "../domain/slug";

export const MemberRole = z.enum(["owner", "admin", "member"]);
export type MemberRole = z.infer<typeof MemberRole>;

export const User = z
  .object({
    id: Id,
    displayName: z.string().min(1),
    email: z.email().nullable(),
    avatarSeed: z.string(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "User" });
export type User = z.infer<typeof User>;

export const Membership = z
  .object({ companyId: Id, companySlug: Slug, companyName: z.string(), role: MemberRole })
  .meta({ id: "Membership" });
export type Membership = z.infer<typeof Membership>;

export const MeResponse = z.object({ user: User, memberships: z.array(Membership) }).meta({ id: "MeResponse" });
export type MeResponse = z.infer<typeof MeResponse>;
