# Verified publication rollout

Use this for an external publish type where a team owns a GitHub-backed production destination. The command observes releases. It has no Git or deployment write operations. Leave both environment variables unset to disable historical verification. No database migration is required.

## Configure the publisher

1. Identify the company, function, deliverable type and terminal stage by ID. Inspect existing pinned policies, approved revision IDs, pending owner receipts, URL fields and destination scopes before enabling repair. Verify the deployment issuer and production mapping independently of agent messages.
2. Use the existing versioned evidence configuration with the current expected version. The target policy must use stage_owner, requireApproval=true and accepted status published. Declare revisionId, status and externalReference as required text fields and revisionId as identity. Set publicationUrlField to the declared text field holding the public URL. Set browserOrigin to the production origin when known. Do not include a person receipt. Optional publishedAt and dateSource can be supplied from the deployment. Other required fields must have trusted bindings or reconciliation fails.
3. Adopt this definition for eligible open work through migrateWorkProductIds. Keep sent IDs out of that list. Existing installations retain their historical settings. An explicit human handoff remains a separate person policy. The SEO 1.0.4 catalog release covers fresh installs. It cannot change deployed teams.

## Configure historical verification

Provide the server with FLYWHEEL_PUBLICATION_GITHUB_TOKEN, a read-only token limited to the relevant repository contents and deployments. Set FLYWHEEL_PUBLICATION_BINDINGS to an absolute path to an operator-controlled JSON file outside agent workspaces. Keep the file and token inaccessible to agent processes. Each tuple must occur exactly once. Substitute actual UUIDs.

```json
[{
  "companyId": "<company UUID>",
  "functionId": "<function UUID>",
  "typeId": "<deliverable type UUID>",
  "stageId": "<terminal stage UUID>",
  "allowedPolicyIds": ["<reviewed historical policy UUID>", null],
  "repository": "example/site",
  "branch": "main",
  "environment": "Production",
  "issuer": "deploy[bot]",
  "baseUrl": "https://example.org/releases/",
  "root": "content/releases",
  "suffix": "/index.md",
  "urlField": "url"
}]
```

Include null only when intentionally authorizing pre-policy records. Where the original authorization has a scope, specify destination and account equal to the approved values. The resolver accepts one URL segment beneath baseUrl. The example maps /releases/v1 to content/releases/v1/index.md. Use suffix ".md" for flat files.

By default GitHub must flag the deployment as production. Some providers emit production_environment=false even for production. Only when independently established, configure productionStatusHostSuffix to restrict successful deployment status URLs to a provider tenant suffix, for example "-example.vercel.app". The configured repository, branch, non-transient deployment, exact environment, deployment creator and status creator still have to match. Never use a shared provider suffix. A missing token, incomplete paginated history, a timeout or ambiguous content cannot confirm a release. The resolver follows at most 128 first-parent commits within 45 seconds. Extend coverage with a reviewed source adapter if needed.

## Allow selected publishing metadata to change

The default compares every byte of the approved revision. For a destination that changes YAML front matter, add an explicit list to the operator binding. For example, `"mutableFrontMatter": ["date", "author", "tags", "description", "image"]` allows those top-level fields to be added, removed or changed. Grant only the fields that the destination is allowed to rewrite. The agent cannot supply this list. The deployment timestamp still comes from the verified provider event.

Both files must have valid delimited front matter and a nonempty body for an exception. Only complete single-line fields are eligible, including inline lists. Protected metadata, Markdown, whitespace and line endings outside those fields must still match byte for byte. The verifier rejects ambiguous YAML, duplicate keys, aliases and multiple introductions. For a permitted difference the evidence source records `changedFields`, `approvedDigest` and the deployed file's `digest`. Exact matches retain the original evidence format.

## Exercise on an isolated restore before enabling writes

Call flywheel_reconcile_publication from the current lead's task for each eligible product. The request carries only workProductId, source set to "production", revisionId and optionally a numeric releaseId string. The release ID constrains the result and cannot choose a later timestamp. No owner message or public URL belongs in this request. Success returns the existing work detail with outcome.status published. A failed check leaves the original record untouched.

Compare the library, publication Inbox keys, timestamps, evidence targets, account and lookback records, and scheduled result checks before and after. Retry the identical requests. Already verified observations must produce no writes. Inspect any disputed revision separately. Never strip front matter to force a match. A successful local replay does not authorize production writes. Disable further repairs by removing the binding. Preserve the audit records of completed repairs.
