import { z } from "zod";

const Count = z.number().int().min(0);

/**
 * What a delete of a business function or a team removes. The server counts it with no writes.
 *
 * The person reads these counts before they type the name to confirm. `toolsToOrganization` names the tools that
 * only this team can use today. After the delete, the whole organization can use them.
 */
export const RemovalPreview = z
  .object({
    name: z.string().min(1),
    agents: Count,
    openTasks: Count,
    closedTasks: Count,
    routines: Count,
    measures: Count,
    rules: Count,
    documents: Count,
    memoryDocuments: Count,
    toolsToOrganization: z.array(z.string()),
  })
  .meta({ id: "RemovalPreview" });
export type RemovalPreview = z.infer<typeof RemovalPreview>;
