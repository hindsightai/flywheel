import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { businessFunctions, measures, type Executor } from "@hindsight-os/db";
import { type Fact, type FactRecord } from "@hindsight-os/shared";
import { ValidationError } from "../errors";

const id = z.string().trim().min(1).max(120);
// amountCents uses integer hundredths of the named currency, independent of the source’s native exponent.
const money = {
  currency: z.string().regex(/^[A-Z]{3}$/), amountCents: z.number().int().safe(),
  revision: z.number().int().positive(), readAt: z.iso.datetime(),
};
export interface MetricSourceBinding {
  accountId: string;
  qualificationCriterion?: string;
  balanceLedgerForCurrency?: Readonly<Record<string, string>>;
  read(): Promise<unknown[]>;
}
export type MetricSourceFor = (companyId: string, functionId: string, measureKey: string) => Promise<MetricSourceBinding | null>;

const report = z.discriminatedUnion("kind", [
  z.object({ ...money, kind: z.literal("reconciled_balance"), reconciled: z.literal(true), ledgerId: id, date: z.iso.date() }),
  z.object({ ...money, kind: z.literal("payment"), state: z.enum(["confirmed", "void"]), id, date: z.iso.date() }),
  z.object({ ...money, kind: z.literal("qualified_opportunity"), id, criterion: id, qualifiedOn: z.iso.date(), creditedCampaigns: z.array(id).max(100) }),
]);

/** Server-side adapter boundary for a complete reconciled balance, a bank posting or a CRM qualification.
 * A connector adapter authenticates the source and binds its account to the function before calling this.
 * Agent tool output and numeric evidence alone cannot enter here.
 */
export async function ingestSourceReportWithin(
  tx: Executor, companyId: string, functionId: string, expectedMeasureId: string, binding: MetricSourceBinding, input: unknown,
  write: (tx: Executor, companyId: string, input: FactRecord, actor: null, source: "connector") => Promise<Fact>,
) {
  const row = report.parse(input);
  const account = encodeURIComponent(id.max(50).parse(binding.accountId));
  const opportunity = row.kind === "qualified_opportunity";
  const solution = opportunity ? "book-qualified-meetings" : "order-to-cash";
  const key = opportunity ? "qualified-pipeline" : row.kind === "payment" ? "cash-received" : "amount-outstanding";
  const [measure] = await tx.select({ id: measures.id, meaning: measures.meaning }).from(measures)
    .innerJoin(businessFunctions, and(eq(businessFunctions.id, measures.businessFunctionId), eq(businessFunctions.companyId, measures.companyId)))
    .where(and(eq(measures.id, expectedMeasureId), eq(measures.companyId, companyId), eq(measures.businessFunctionId, functionId), inArray(measures.key, key === "amount-outstanding" ? [key, "reconciled-amount-outstanding"] : [key]),
      eq(measures.source, "connector"), eq(measures.unit, "money_cents"), eq(businessFunctions.solutionKey, solution)));
  if (!measure?.meaning) throw new ValidationError("No matching source measure in this function.", { field: "businessFunctionId" });
  if (opportunity && row.criterion !== binding.qualificationCriterion) throw new ValidationError("The opportunity does not meet the configured qualification criterion.", { field: "criterion" });
  const balance = row.kind === "reconciled_balance";
  if (balance && binding.balanceLedgerForCurrency?.[row.currency] !== row.ledgerId) {
    throw new ValidationError("The balance must come from the configured consolidated ledger for this currency.", { field: "ledgerId" });
  }
  const sourceSubjectId = account + "/" + encodeURIComponent(balance ? row.ledgerId : row.id);
  const effectiveDate = opportunity ? row.qualifiedOn : row.date;
  const dimensions: Record<string,string> = {};
  if (opportunity) {
    dimensions.criterion = row.criterion;
    const campaigns = [...new Set(row.creditedCampaigns)];
    if (campaigns.length === 1) dimensions.campaign = campaigns[0]!;
  }
  return write(tx, companyId, {
    measureId: measure.id, taskId: null, sampleSize: null, dimensions, sourceSubjectId, effectiveDate,
    observationKey: balance ? [sourceSubjectId, row.currency, effectiveDate].join("/") : sourceSubjectId,
    revision: row.revision, currency: row.currency, readAt: row.readAt,
    value: row.kind === "payment" && row.state === "void" ? 0 : row.amountCents,
  }, null, "connector");
}
