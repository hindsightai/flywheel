import { z } from "zod";
import { Capability } from "../domain/capabilities";
import { MemberRole } from "../domain/roles";
import { Id, Slug } from "../domain/slug";
import { User } from "./users";

/**
 * A password, as the API accepts one.
 *
 * A length floor and nothing else. No character-class rule, because a rule that forces a digit and a symbol
 * makes people write `Password1!` — it narrows the space an attacker searches rather than widening it. Twelve
 * characters of anything beats eight characters of four classes, and the real defence is the scrypt cost and
 * the rate limit, both of which are somewhere a user cannot weaken them.
 *
 * The ceiling is not a policy, it is a denial-of-service bound: scrypt hashes whatever it is given.
 */
export const Password = z.string().min(12, "Use at least 12 characters").max(256);

export const SignInRequest = z.object({ email: z.email(), password: z.string().min(1) }).meta({ id: "SignInRequest" });
export type SignInRequest = z.infer<typeof SignInRequest>;

/**
 * What a sign-in returns. The token is not in here: it is in an HttpOnly cookie, which is the point — a token
 * in a response body is a token script can read, and a token script can read is a token an injected script
 * can exfiltrate.
 */
export const SignInResponse = z.object({ user: User }).meta({ id: "SignInResponse" });
export type SignInResponse = z.infer<typeof SignInResponse>;

export const SessionResponse = z
  .object({
    /** Null when nobody is signed in. A 200 rather than a 401, because "are we signed in" is a question a page asks on load. */
    user: User.nullable(),
    /** False until somebody sets a password; the web uses it to show the claim screen instead of the sign-in one. */
    claimed: z.boolean(),
    /** True while the instance is unclaimed and the seeded operator is answering: the web hides sign-out. */
    localMode: z.boolean(),
  })
  .meta({ id: "SessionResponse" });
export type SessionResponse = z.infer<typeof SessionResponse>;

/** The first sign-up on an unclaimed instance. It makes the person an owner of every company already here. */
export const ClaimInstanceRequest = z
  .object({ displayName: z.string().min(1).max(120), email: z.email(), password: Password })
  .meta({ id: "ClaimInstanceRequest" });
export type ClaimInstanceRequest = z.infer<typeof ClaimInstanceRequest>;

export const ChangePasswordRequest = z
  .object({ currentPassword: z.string().min(1), newPassword: Password })
  .meta({ id: "ChangePasswordRequest" });
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequest>;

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

/** A member of a company, as a listing shows one. No credential of any kind appears here. */
export const Member = z
  .object({
    userId: Id,
    slug: Slug,
    displayName: z.string(),
    email: z.email().nullable(),
    avatarSeed: z.string(),
    title: z.string(),
    role: MemberRole,
    grants: z.array(z.string()),
    archivedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Member" });
export type Member = z.infer<typeof Member>;

export const MemberList = z.object({ items: z.array(Member) }).meta({ id: "MemberList" });
export type MemberList = z.infer<typeof MemberList>;

export const UpdateMemberRequest = z.object({ role: MemberRole }).meta({ id: "UpdateMemberRequest" });
export type UpdateMemberRequest = z.infer<typeof UpdateMemberRequest>;

export const UpdateGrantsRequest = z.object({ grants: z.array(Capability) }).meta({ id: "UpdateGrantsRequest" });
export type UpdateGrantsRequest = z.infer<typeof UpdateGrantsRequest>;

export const INVITE_TYPES = ["company_join", "bootstrap_ceo"] as const;
export const InviteType = z.enum(INVITE_TYPES);
export type InviteType = z.infer<typeof InviteType>;

export const CreateInviteRequest = z
  .object({
    email: z.email().optional(),
    role: MemberRole.default("member"),
    type: InviteType.default("company_join"),
    /** Days. Bounded because an invite that never expires is a credential nobody remembers issuing. */
    expiresInDays: z.number().int().min(1).max(30).default(7),
  })
  .meta({ id: "CreateInviteRequest" });
export type CreateInviteRequest = z.infer<typeof CreateInviteRequest>;

/**
 * An invite as the issuer sees it. `token` appears exactly once, in the create response, and never again:
 * a listing that returned it would turn read access to the members page into the ability to join as anyone.
 */
export const Invite = z
  .object({
    id: Id,
    companyId: Id.nullable(),
    type: InviteType,
    email: z.email().nullable(),
    role: MemberRole,
    expiresAt: z.iso.datetime(),
    acceptedAt: z.iso.datetime().nullable(),
    acceptedByUserId: Id.nullable(),
    revokedAt: z.iso.datetime().nullable(),
    createdByUserId: Id.nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Invite" });
export type Invite = z.infer<typeof Invite>;

export const CreatedInvite = z.object({ invite: Invite, token: z.string(), url: z.string() }).meta({ id: "CreatedInvite" });
export type CreatedInvite = z.infer<typeof CreatedInvite>;

export const InviteList = z.object({ items: z.array(Invite) }).meta({ id: "InviteList" });
export type InviteList = z.infer<typeof InviteList>;

/**
 * What the person holding the link is shown before they accept.
 *
 * Deliberately thin: the company's name and who invited them, and nothing about its contents. An invite link
 * is a URL that can be forwarded, and a landing page that listed the company's agents or projects would make
 * forwarding it a disclosure.
 */
export const InviteLanding = z
  .object({
    companyName: z.string().nullable(),
    companySlug: Slug.nullable(),
    invitedBy: z.string().nullable(),
    role: MemberRole,
    type: InviteType,
    email: z.email().nullable(),
    /** The person needs an account; the web shows a sign-in form rather than a sign-up when this is true. */
    emailHasAccount: z.boolean(),
  })
  .meta({ id: "InviteLanding" });
export type InviteLanding = z.infer<typeof InviteLanding>;

export const AcceptInviteRequest = z
  .object({ displayName: z.string().min(1).max(120).optional(), password: Password.optional() })
  .meta({ id: "AcceptInviteRequest" });
export type AcceptInviteRequest = z.infer<typeof AcceptInviteRequest>;

export const AcceptInviteResponse = z.object({ user: User, companyId: Id.nullable(), companySlug: Slug.nullable() }).meta({ id: "AcceptInviteResponse" });
export type AcceptInviteResponse = z.infer<typeof AcceptInviteResponse>;

export const JOIN_REQUEST_KINDS = ["human", "agent", "both"] as const;
export const JoinRequestKind = z.enum(JOIN_REQUEST_KINDS);
export type JoinRequestKind = z.infer<typeof JoinRequestKind>;

export const JOIN_REQUEST_STATUSES = ["pending", "approved", "rejected"] as const;
export const JoinRequestStatus = z.enum(JOIN_REQUEST_STATUSES);
export type JoinRequestStatus = z.infer<typeof JoinRequestStatus>;

export const JoinRequest = z
  .object({
    id: Id,
    companyId: Id,
    kind: JoinRequestKind,
    requestedBy: z.object({ userId: Id, displayName: z.string(), email: z.email().nullable(), avatarSeed: z.string() }),
    note: z.string(),
    status: JoinRequestStatus,
    decidedAt: z.iso.datetime().nullable(),
    decidedByUserId: Id.nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "JoinRequest" });
export type JoinRequest = z.infer<typeof JoinRequest>;

export const JoinRequestList = z.object({ items: z.array(JoinRequest) }).meta({ id: "JoinRequestList" });
export type JoinRequestList = z.infer<typeof JoinRequestList>;

export const CreateJoinRequest = z.object({ kind: JoinRequestKind.default("human"), note: z.string().max(1000).default("") }).meta({ id: "CreateJoinRequest" });
export type CreateJoinRequest = z.infer<typeof CreateJoinRequest>;

export const ApproveJoinRequest = z.object({ role: MemberRole.default("member") }).meta({ id: "ApproveJoinRequest" });
export type ApproveJoinRequest = z.infer<typeof ApproveJoinRequest>;

/** A key that acts as a person. `lastFour` identifies one in a list; the value is returned once, on create. */
export const BoardApiKey = z
  .object({
    id: Id,
    name: z.string(),
    companyId: Id.nullable(),
    lastFour: z.string(),
    lastUsedAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "BoardApiKey" });
export type BoardApiKey = z.infer<typeof BoardApiKey>;

export const BoardApiKeyList = z.object({ items: z.array(BoardApiKey) }).meta({ id: "BoardApiKeyList" });
export type BoardApiKeyList = z.infer<typeof BoardApiKeyList>;

export const CreateBoardApiKeyRequest = z.object({ name: z.string().min(1).max(80), companyId: Id.nullable().default(null) }).meta({ id: "CreateBoardApiKeyRequest" });
export type CreateBoardApiKeyRequest = z.infer<typeof CreateBoardApiKeyRequest>;

export const CreatedBoardApiKey = z.object({ key: BoardApiKey, token: z.string() }).meta({ id: "CreatedBoardApiKey" });
export type CreatedBoardApiKey = z.infer<typeof CreatedBoardApiKey>;

/**
 * The device-login handshake. `userCode` is the short string a person reads off their terminal and types into
 * a browser; `deviceCode` is the long secret the CLI polls with and is never shown to anyone.
 */
export const CliAuthChallenge = z
  .object({ id: Id, userCode: z.string(), verificationUrl: z.string(), expiresAt: z.iso.datetime(), status: z.enum(["pending", "approved", "cancelled", "expired", "collected"]) })
  .meta({ id: "CliAuthChallenge" });
export type CliAuthChallenge = z.infer<typeof CliAuthChallenge>;

export const CreatedCliAuthChallenge = z.object({ challenge: CliAuthChallenge, deviceCode: z.string() }).meta({ id: "CreatedCliAuthChallenge" });
export type CreatedCliAuthChallenge = z.infer<typeof CreatedCliAuthChallenge>;

export const CreateCliAuthChallengeRequest = z.object({ label: z.string().max(120).default("") }).meta({ id: "CreateCliAuthChallengeRequest" });
export type CreateCliAuthChallengeRequest = z.infer<typeof CreateCliAuthChallengeRequest>;

/** What the CLI collects once the person has approved in a browser. The token is in the body here, not a cookie: the caller is a terminal. */
export const CliAuthResult = z.object({ status: z.enum(["pending", "approved", "cancelled", "expired", "collected"]), token: z.string().nullable(), user: User.nullable() }).meta({ id: "CliAuthResult" });
export type CliAuthResult = z.infer<typeof CliAuthResult>;

/** A person's public profile, as `/u/:slug` shows it. No email: a handle is public, an address is not. */
export const UserProfile = z
  .object({ slug: Slug, displayName: z.string(), avatarSeed: z.string(), title: z.string(), bio: z.string(), timezone: z.string().nullable(), memberSince: z.iso.datetime() })
  .meta({ id: "UserProfile" });
export type UserProfile = z.infer<typeof UserProfile>;

export const UserDirectoryEntry = z
  .object({ userId: Id, slug: Slug, displayName: z.string(), avatarSeed: z.string(), title: z.string(), role: MemberRole })
  .meta({ id: "UserDirectoryEntry" });
export type UserDirectoryEntry = z.infer<typeof UserDirectoryEntry>;

export const UserDirectory = z.object({ items: z.array(UserDirectoryEntry) }).meta({ id: "UserDirectory" });
export type UserDirectory = z.infer<typeof UserDirectory>;

export const InstanceAdmin = z
  .object({ userId: Id, slug: Slug, displayName: z.string(), email: z.email().nullable(), isInstanceAdmin: z.boolean(), createdAt: z.iso.datetime() })
  .meta({ id: "InstanceAdmin" });
export type InstanceAdmin = z.infer<typeof InstanceAdmin>;

export const InstanceAdminList = z.object({ items: z.array(InstanceAdmin) }).meta({ id: "InstanceAdminList" });
export type InstanceAdminList = z.infer<typeof InstanceAdminList>;

export const CompanyAccessEntry = z.object({ companyId: Id, companySlug: Slug, companyName: z.string(), role: MemberRole.nullable() }).meta({ id: "CompanyAccessEntry" });
export type CompanyAccessEntry = z.infer<typeof CompanyAccessEntry>;

export const CompanyAccessList = z.object({ items: z.array(CompanyAccessEntry) }).meta({ id: "CompanyAccessList" });
export type CompanyAccessList = z.infer<typeof CompanyAccessList>;

export const SetCompanyAccessRequest = z
  .object({ entries: z.array(z.object({ companyId: Id, role: MemberRole.nullable() })) })
  .meta({ id: "SetCompanyAccessRequest" });
export type SetCompanyAccessRequest = z.infer<typeof SetCompanyAccessRequest>;
