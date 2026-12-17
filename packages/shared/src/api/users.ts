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

/** One organization the person may see, and the person's role in it. Both come from the TENANCY slot. */
export const Membership = z
  .object({ companyId: Id, companySlug: Slug, companyName: z.string(), role: MemberRole })
  .meta({ id: "Membership" });
export type Membership = z.infer<typeof Membership>;

export const MeResponse = z.object({ user: User, memberships: z.array(Membership) }).meta({ id: "MeResponse" });
export type MeResponse = z.infer<typeof MeResponse>;

/** `PATCH /api/v1/me/profile`. A rename here renames the person on every screen, because screens read the row. */
export const UpdateProfileRequest = z
  .object({
    displayName: z.string().min(1).max(120).optional(),
    slug: Slug.optional(),
    title: z.string().max(120).optional(),
    bio: z.string().max(2000).optional(),
    timezone: z.string().max(64).nullable().optional(),
  })
  .meta({ id: "UpdateProfileRequest" });
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequest>;

/** A person's public profile, as `/u/:slug` shows it. No email: a handle is public, an address is not. */
export const UserProfile = z
  .object({ slug: Slug, displayName: z.string(), avatarSeed: z.string(), title: z.string(), bio: z.string(), timezone: z.string().nullable(), memberSince: z.iso.datetime() })
  .meta({ id: "UserProfile" });
export type UserProfile = z.infer<typeof UserProfile>;

/** One person a mention can name. The role comes from the TENANCY slot. */
export const UserDirectoryEntry = z
  .object({ userId: Id, slug: Slug, displayName: z.string(), avatarSeed: z.string(), title: z.string(), role: MemberRole })
  .meta({ id: "UserDirectoryEntry" });
export type UserDirectoryEntry = z.infer<typeof UserDirectoryEntry>;

export const UserDirectory = z.object({ items: z.array(UserDirectoryEntry) }).meta({ id: "UserDirectory" });
export type UserDirectory = z.infer<typeof UserDirectory>;
