# Catalog measurement inventory before migration

The installer in `apps/server/src/services/solutions.ts` derives one measure per report and creates a 30-day latest-reading KPI. The table describes the source of each reading. A sum of readings from different days can have different units or scope from the named KPI.

The runtime counters in `apps/server/src/repos/facts.ts` query sent-out work products, their creation and send-out dates, and send-back activity. For external tools, `apps/server/src/services/facts.ts` checks a numeric tool result or the active browser origin. Those checks do not establish the field, reporting date or identity of the subject. External connector entries have no dedicated typed metric reader in this baseline.

| Function | Measure key | Declared source | Scope and unit | Calculation and actual reader |
|---|---|---|---|---|
| run-a-youtube-channel | video-views | browser · YouTube Studio | Video, count | Publisher reads Studio lifetime views |
| run-a-youtube-channel | watch-time | browser · YouTube Studio | Video, percent | Percent unit and average-share suggestion, ambiguous label |
| run-a-youtube-channel | video-engagement | browser · YouTube Studio | Video, count | Conflicting routine (engaged views) and label (likes/comments) |
| automate-seo-strategy | clicks-from-search | browser · Search Console | Function, count | Agent reads named page; field and period unclassified |
| automate-seo-strategy | non-brand-clicks-from-search | browser · Search Console | Function, count | Agent reads named page; field and period unclassified |
| automate-seo-strategy | average-position-in-search | browser · Search Console | Function, count | Agent reads named page; field and period unclassified |
| automate-seo-strategy | articles-published | count · article rows | Function, count | Recount sent-out work products |
| get-recommended-in-ai-tools | questions-that-cite-us | browser · ChatGPT | Function, count | Agent reads named page; field and period unclassified |
| get-recommended-in-ai-tools | source-pages-published | count · source page rows | Function, count | Recount sent-out work products |
| publish-long-form-content | long-form-pieces-published | count · long-form piece rows | Function, count | Recount sent-out work products |
| publish-long-form-content | visits-to-long-form-pages | browser · Google Analytics | Function, count | Agent reads named page; field and period unclassified |
| distribute-content-on-social | social-posts-published | count · social post rows | Function, count | Recount sent-out work products |
| turn-visitors-into-customers | visitor-conversion-rate | connector · PostHog | Function, percent | Agent reads external tool; field and period unclassified |
| turn-visitors-into-customers | conversions | connector · PostHog | Function, count | Agent reads external tool; field and period unclassified |
| turn-visitors-into-customers | tests-decided | count · test rows | Function, count | Recount sent-out work products |
| book-qualified-meetings | meetings-booked | connector · Calendly | Function, count | Agent reads external tool; field and period unclassified |
| book-qualified-meetings | leads-approved-with-no-change | count · lead rows | Function, percent | Recount percent of sent-out items with no send-back |
| book-qualified-meetings | days-from-first-contact-to-a-meeting | count · lead rows | Function, count | Recount median days from item creation to send-out |
| run-social-media | posts-published | count · post rows | Function, count | Recount sent-out work products |
| run-social-media | posts-approved-with-no-change | count · post rows | Function, percent | Recount percent of sent-out items with no send-back |
| run-social-media | days-from-idea-to-published-post | count · post rows | Function, count | Recount median days from item creation to send-out |
| write-and-send-the-newsletter | issues-sent | count · issue rows | Function, count | Recount sent-out work products |
| write-and-send-the-newsletter | issues-approved-with-no-change | count · issue rows | Function, percent | Recount percent of sent-out items with no send-back |
| write-and-send-the-newsletter | days-from-plan-to-sent | count · issue rows | Function, count | Recount median days from item creation to send-out |
| write-and-send-the-newsletter | open-rate | count · issue rows | Function, percent | No implemented counter |
| answer-support-tickets | tickets-opened | connector · Intercom | Function, count | Agent reads external tool; field and period unclassified |
| answer-support-tickets | tickets-resolved | count · ticket rows | Function, count | Recount sent-out work products |
| answer-support-tickets | tickets-approved-with-no-change | count · ticket rows | Function, percent | Recount percent of sent-out items with no send-back |
| answer-support-tickets | days-to-resolve-a-ticket | count · ticket rows | Function, count | Recount median days from item creation to send-out |
| keep-documentation-up-to-date | open-documentation-issues | connector · GitHub | Function, count | Agent reads external tool; field and period unclassified |
| keep-documentation-up-to-date | pages-published | count · page rows | Function, count | Recount sent-out work products |
| keep-documentation-up-to-date | days-from-flag-to-published-page | count · page rows | Function, count | Recount median days from item creation to send-out |
| process-vendor-invoices | bills-awaiting-payment | connector · Xero | Function, count | Agent reads external tool; field and period unclassified |
| process-vendor-invoices | invoices-approved-with-no-change | count · invoice rows | Function, percent | Recount percent of sent-out items with no send-back |
| process-vendor-invoices | days-from-receipt-to-approval | count · invoice rows | Function, count | Recount median days from item creation to send-out |
| process-vendor-invoices | amount-approved-this-month | count · invoice rows | Function, money_cents | No implemented counter |
| order-to-cash | invoices-approved-with-no-change | count · deal rows | Function, percent | Recount percent of sent-out items with no send-back |
| order-to-cash | days-from-close-to-cash | count · deal rows | Function, count | Recount median days from item creation to send-out |
| order-to-cash | amount-outstanding | count · deal rows | Function, money_cents | No implemented counter |
| screen-and-schedule-job-applicants | interviews-on-the-calendar | connector · Google Calendar | Function, count | Agent reads external tool; field and period unclassified |
| screen-and-schedule-job-applicants | applicants-screened | count · applicant rows | Function, count | Recount sent-out work products |
| screen-and-schedule-job-applicants | days-from-application-to-a-scheduled-interview | count · applicant rows | Function, count | Recount median days from item creation to send-out |
| onboard-new-employees | new-hires-ready-on-day-one | count · new hire rows | Function, count | Recount sent-out work products |
| onboard-new-employees | days-from-accepted-offer-to-ready | count · new hire rows | Function, count | Recount median days from item creation to send-out |
| onboard-new-employees | steps-approved-with-no-change | count · new hire rows | Function, percent | Recount percent of sent-out items with no send-back |
| watch-competitors | battlecards-published | count · battlecard rows | Function, count | Recount sent-out work products |
| look-for-investment-opportunities | opportunities-screened | count · opportunity rows | Function, count | Recount sent-out work products |
| look-for-investment-opportunities | days-from-found-to-decided | count · opportunity rows | Function, count | Recount median days from item creation to send-out |
| look-for-investment-opportunities | amount-committed | count · opportunity rows | Function, money_cents | No implemented counter |

Build your own has no reports. The three migration slices introduce explicit definitions. Other entries retain their original readers.

## Authoritative source integration

The shipped bank, accounting and CRM connections have no adapter supplying these measurements. A server integration supplies `AppDeps.metricSourceFor` and resolves a trusted binding for the organization, function and measure. `collect_source_readings` accepts the measure ID. The binding provides its account identity, the configured CRM qualification criterion or the consolidated ledger ID for each currency, and the authenticated source records. A successful empty read records the connection state. A disconnected check preserves earlier evidence.

| Measure | Required source fields | Identity and correction |
|---|---|---|
| Outstanding balance | Reconciled account-wide balance in hundredths of the stated currency, ledger ID, ISO currency, as-of date, read time and revision | Account, ledger, currency and reporting date identify the balance. A later revision corrects that period. |
| Cash received | Confirmed or voided payment, payment ID, amount in hundredths of the stated currency, ISO currency, payment date, read time and revision | The account and payment ID identify an event. A correction can revise the original date, currency or amount. A void supersedes its confirmed value with zero. |
| Qualified pipeline | Opportunity ID, amount in hundredths of the stated currency, ISO currency, qualifying criterion, qualification date, list of all credited campaigns, read time and revision | The account and opportunity ID identify an event. Exactly one distinct credited campaign receives the amount. Missing and multiple campaign credits remain unallocated. |

The cash KPI totals the seven reporting dates ending on each observed date. Its unit `money_cents` always represents hundredths of the named currency. An adapter converts the source amount exactly into integer hundredths before collection and declines amounts requiring finer precision. The ISO currency stays with the observation.

The operational duration in new order-to-cash teams is the median elapsed time from a deal row's creation to its terminal case closure. The earlier send-out counter selected deliverables and therefore had no eligible deal rows in a standard installation. Existing readings keep their original key.
