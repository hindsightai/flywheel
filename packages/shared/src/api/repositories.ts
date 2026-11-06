import { z } from "zod";
import { Id, Slug } from "../domain/slug";

/** A repository on GitHub, by its owner and name. */
const GithubName = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9_.-]+$/, "Give the name as GitHub shows it");

/** A person picks a repository for a delivery, through the channel that holds the GitHub App. */
export const RepositoryDeliver = z
  .object({
    endpointId: Id,
    owner: GithubName,
    name: GithubName,
  })
  .strict()
  .meta({ id: "RepositoryDeliver" });
export type RepositoryDeliver = z.infer<typeof RepositoryDeliver>;

/** Where a function delivers one key. A delivery with no repository names only its kind. */
export const FunctionDelivery = z
  .object({
    deliveryKey: Slug,
    kind: z.string(),
    repository: z.object({ id: Id, owner: z.string(), name: z.string(), defaultBranch: z.string(), previewHost: z.string().nullable().default(null) }).nullable(),
    /** Whether GitHub protects the default branch, read now. Null with no repository, or when GitHub did not answer. */
    protected: z.boolean().nullable().default(null),
  })
  .meta({ id: "FunctionDelivery" });
export type FunctionDelivery = z.infer<typeof FunctionDelivery>;

export const FunctionDeliveryList = z.object({ items: z.array(FunctionDelivery) }).meta({ id: "FunctionDeliveryList" });
export type FunctionDeliveryList = z.infer<typeof FunctionDeliveryList>;

/** What a pick answers. `protected` says whether GitHub stops a merge to the default branch with no review. */
export const RepositoryDelivered = z
  .object({
    delivery: FunctionDelivery,
    /** Null when a person took the stage away from the engineer. */
    engineerAgentId: Id.nullable(),
    protected: z.boolean(),
    changed: z.boolean(),
  })
  .meta({ id: "RepositoryDelivered" });
export type RepositoryDelivered = z.infer<typeof RepositoryDelivered>;
