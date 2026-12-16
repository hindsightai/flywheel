import { z } from "zod";

export const ApiErrorCode = z.enum([
  "validation_failed",
  "not_found",
  "conflict",
  "connector_oauth_client_required",
  "connector_oauth_offline_required",
  "connector_oauth_service_unavailable",
  "stale_review_return",
  "inapplicable_review_return",
  "delivery_approval_required",
  "hindsight_unavailable",
  "internal",
  "unauthorized",
  "forbidden",
  "run_not_active",
  "missing_claim",
  // P3: `ForbiddenError` promotes `details.code` to `error.code` (apps/server/src/errors.ts), so every code a 403 can
  // carry has to be in this enum or the response body fails its own `ApiError` contract.
  "outside_boundary",
  /** P11d D4: 403 from the agent deliverable door. Only the project's lead attaches; a teammate reports its work. */
  "not_project_lead",
  /** The route is not on the agent allowlist (apps/server/src/auth/agent-surface.ts): the operator's surface, refused to an agent key. */
  "operator_only",
  /** 400: the route is on the agent allowlist, but a slot in the path holds a value it cannot take. */
  "bad_argument",
  "assignment_blocked",
  "not_requester",
  "not_the_asker",
  /** The web app's /api proxy could not reach the server (apps/web/src/app/api/[...path]/route.ts). */
  "api_unreachable",
  /** This instance has no secrets key, so a secret cannot be stored (the CLI's `onboard` generates one). */
  "secrets_unavailable",
  /**
   * P5a. Two reasons a code has to be in this enum: `ForbiddenError` promotes `details.code` onto `error.code`,
   * and `DomainError`'s first parameter is typed `ApiErrorCode`, so a code missing here is a compile error at the
   * `throw`, not a surprise in a response body.
   *
   * `tool_denied` and `tool_class_not_allowed` are not response codes, deliberately: a refused tool call is a 200
   * `AgentToolResult` with `status: "denied"` and a sentence, because a refusal is something the model reads and
   * acts on, not a protocol error. They are here so the invocation row's `reason`, the audit event's `reasonCode`
   * and the agent's message all draw from one named set, and so a future route that does need to 403 on one
   * cannot invent a new spelling.
   */
  "low_trust_write_tool",   // 403: a write connection granted to a reviewed agent
  "secret_not_bound",       // 403: a key outside a reviewed agent's allowedSecretBindings
  "arguments_changed",      // 409: the approved hash and the about-to-send hash differ
  "tool_runtime_unavailable", // 502: a local MCP child would not start
  "tool_denied",            // never a response code; see the note above
  "tool_class_not_allowed", // never a response code; see the note above
  // P4a. `DomainError`'s first parameter is this enum, so a code missing here is a compile error at the throw.
  "environment_invalid_config",     // 422: a provider's validateConfig refused, or a secret field held a value
  "environment_unsupported_driver", // 422: an agent pointed at an environment its harness cannot run under
  "environment_lease_unavailable",  // 502: the provider would not give a lease to a probe or a run
  /**
   * P6b W1. The person-side gate (`apps/server/src/auth/capabilities.ts`). 403, with `details.capability` and
   * `details.role` naming what was needed and what the person has, so the web can render one sentence that
   * says which rather than "forbidden".
   *
   * Distinct from `missing_claim`, which is the agent-side gate. They are never merged: an agent's authority
   * is its trust preset capped by its key, a person's is their role plus their grants, and a request acting
   * for a person through an agent must be the intersection rather than either one.
   */
  "missing_capability",
  /** 409: the last owner of a company cannot be demoted or archived, because nobody could then administer it. */
  "last_owner",
  /** 410: an invite, a claim link or a device-login code that has expired, been used, or been revoked. */
  "link_no_longer_valid",
  /** Browsers: the hosted-browser provider refused or could not be reached. */
  "browser_use",
  /**
   * P2.4. 416 from `GET /api/v1/assets/{assetId}/content`: the request named a byte range the file does not hold.
   * A video player seeks by asking for a range, so the player has to be told the range was wrong rather than
   * handed the wrong bytes.
   */
  "range_not_satisfiable",
  /**
   * 409: a rule holds the act, so the act waits for a person.
   *
   * The server refuses the act and names the rule and the approval the act now waits for. An agent reads the
   * sentence and goes on with other work. A person decides the approval.
   */
  "held",
  /** 409: an agent tried to close a task while the person still owes an answer on it. */
  "waits_on_person",
  "wip_cap",
  /** 409: a send-out from a stage that does not finish the work. The sentence names the stage the task is in and the stages it goes out from. */
  "not_a_finishing_stage",
  /** 409: a routine's run filed no work, so nothing goes to a person for review. The agent marks the task done. */
  "nothing_to_review",
  /**
   * 409: a person declined an offer to change a rule that the product is not making.
   *
   * The count no longer earns it, or the product already asked and is waiting. So a decline changes nothing.
   */
  "no_offer",
  /** 409: suggest_connection, while an open connect task asks for the same kind of tool. */
  "already_suggested",
  /** 409: suggest_connection, when the person declined the same kind of tool less than 30 days ago. */
  "dismissed_recently",
  /** 409: suggest_connection, when the organization already has a tool of the kind connected. */
  "already_connected",
  /** 422: a reviewer's done or send-back, while a check of the person's rules has no answer, or a done after a failed check. */
  "checks_unanswered",
  /** 422: an agent moves work on after its version failed a check in a send-back, and no new version exists. */
  "fix_not_written",
  /** 409, Part E: the run asked the person about a fault in its own runtime. The server handles that fault. */
  "runtime_fault",
  /** 409, Part E: the run asked the person about a held call that already waits on its own card. */
  "held_call_pending",
  /** 409, Part E: a yes to a runtime fix, after a person changed the agent's setting since the card opened. */
  "setting_changed",
  /** 409: a delete, a rename or a turn-off of a built-in skill. Every agent reads it. */
  "built_in_skill",
  /** 409: a delete or a turn-off of a skill that a stage uses. The sentence gives each stage. */
  "skill_of_a_stage",
]);

export const ApiError = z
  .object({
    error: z.object({
      code: ApiErrorCode,
      message: z.string(),
      details: z.record(z.string(), z.unknown()).optional(),
      requestId: z.string(),
    }),
  })
  .meta({ id: "ApiError" });

export type ApiErrorCode = z.infer<typeof ApiErrorCode>;
export type ApiError = z.infer<typeof ApiError>;
