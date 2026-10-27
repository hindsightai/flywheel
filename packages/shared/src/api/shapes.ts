import { z } from "zod";

/**
 * P11b D1: what kind of company this is.
 *
 * An `initiative` runs on, and key results measure it. A `project` is one bounded job with one thing to hand over,
 * and it carries no key results. The Chief picks from what the Boss said and says why; the Boss changes it in
 * conversation. The Boss is never asked to classify his own request.
 *
 * This module imports nothing but zod on purpose. `api/chief.ts` imports `api/approvals.ts`, so the shape cannot
 * live in either without a cycle, and holding the two labels by hand in both files is how two lists diverge.
 */
export const OrientationShape = z.enum(["initiative", "project"]);
export type OrientationShape = z.infer<typeof OrientationShape>;
