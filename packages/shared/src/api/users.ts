import { z } from "zod";
import { MemberRole } from "../domain/roles";
import { Id, Slug } from "../domain/slug";

export { MEMBER_ROLES, MemberRole } from "../domain/roles";

export const User = z
  .object({
    id: Id,
    slug: Slug,
    displayName: z.string().min(1),
    email: z.email().nullable(),
    avatarSeed: z.string(),
    title: z.string(),
    bio: z.string(),
    timezone: z.string().nullable(),
    lastSeenAt: z.iso.datetime().nullable(),
    archivedAt: z.iso.datetime().nullable(),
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
