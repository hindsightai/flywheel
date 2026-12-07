import { businessFunctions, youtubePublications, type Executor } from "@hindsight-os/db";
import { and, eq } from "drizzle-orm";
import type { WorkProductRow } from "./work-products";
import { currentDeliverableRevisionId } from "./work-product-reads";

/** Release A bridge while an installation awaits conversion to its declared evidence policy. */
export async function legacyPublicationRefusal(tx: Executor, workProduct: WorkProductRow, typeKey: string): Promise<string | null> {
  // Existing installations keep their original release gate until conversion pins the new policy.
  if (typeKey !== "short-video") return null;
  const [fn] = await tx
    .select({ solution: businessFunctions.solutionKey })
    .from(businessFunctions)
    .where(and(eq(businessFunctions.id, workProduct.businessFunctionId), eq(businessFunctions.companyId, workProduct.companyId)));
  if (fn?.solution !== "run-a-youtube-channel") return null;
  const [record] = await tx
    .select({ revisionId: youtubePublications.revisionId })
    .from(youtubePublications)
    .where(and(eq(youtubePublications.workProductId, workProduct.id), eq(youtubePublications.visibility, "public")));
  if (
    record &&
    record.revisionId === workProduct.approvedRevisionId &&
    record.revisionId === (await currentDeliverableRevisionId(tx, workProduct.companyId, workProduct.id))
  )
    return null;
  return "Verify the approved video in YouTube Studio and call record_youtube_publication when it is Public.";
}
