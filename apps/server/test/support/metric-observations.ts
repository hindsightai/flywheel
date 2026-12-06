// Sanitized VM2 observations. The publication date was supplied after the reads.
export const videoObservations = {
  publishedAt: "2026-12-01T18:00:00.000Z",
  vending: [
    { readAt: "2026-12-02T16:00:00.000Z", value: 2100 },
    { readAt: "2026-12-03T16:00:00.000Z", value: 3098 },
  ],
  toll: { readAt: "2026-12-02T17:00:00.000Z", value: 1314 },
} as const;

// Synthetic accounting and CRM fixtures. All identifiers are fictitious.
export const syntheticPayments = [
  { id: "payment-a", date: "2026-11-30", amountCents: 4000, currency: "USD" },
  { id: "payment-b", date: "2026-12-02", amountCents: 6000, currency: "USD" },
] as const;
export const syntheticOpportunity = {
  id: "opportunity-a", campaign: "campaign-a", criterion: "Sales accepted",
  contactedOn: "2026-11-30", qualifiedOn: "2026-12-03", receivedAt: "2026-12-04T17:00:00.000Z",
  amountCents: 500000, currency: "USD",
} as const;
