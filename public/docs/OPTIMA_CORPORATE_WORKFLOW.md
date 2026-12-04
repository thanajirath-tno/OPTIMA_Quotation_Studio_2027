# OPTIMA corporate workflow and development specification

13 October 2026. PEAK is the workflow reference; OPTIMA's approved interface, Maven Pro/Noto Sans Thai, numbering rules and independent financial documents remain the design baseline. This specification separates existing capabilities from future implementation. It is not a claim of production readiness or an accounting-system replacement.

## Business flow

Client request → scope and delivery design → internal cost estimate → Quotation draft → authorized internal review → customer agreement → confirmed training/consulting project → installment Invoice → actual payment/Receipt → delivery milestones → remaining billing/payment → project close and accounting handoff.

A document's preparation status, customer acceptance, delivery progress and payment settlement are different facts. Do not treat an issued quotation as a won project, a paid Invoice as proof of delivery, or an issued Receipt as independently verified bank evidence. Commercial dashboards should separate quoted, accepted, invoiced and received amounts.

## Reference mapping and gaps

| Area | Existing source candidate | OPTIMA development requirement |
| --- | --- | --- |
| Customer information | Manual company, address, tax and contact details | Shared customer master with billing branch, multiple contacts, active/archive state and immutable document snapshots; validate duplicates without assuming every foreign client has a Thai tax ID |
| Services and course scope | Quantity, amount and text rows; multiline details, units, reorder and program title | Approved training/consulting/coaching catalogue and reusable outlines; recorded price clearly distinguished from standard/current price; no invented approved curriculum or rate |
| Project context | Program title and private Pricing cost context | Project code, service type, delivery mode, dates, venue, participants, owner, trainer and client PO/reference; attach to document revisions without changing other issued documents |
| Commercial pricing | Per-line percentage and document fixed discount, include/exclude VAT, currencies and default withholding options | Company-defined rate/margin/discount policies; optional price presets. Any new fixed-per-line discount or mixed VAT treatment requires a new versioned formula and accounting acceptance |
| Quotation review | Draft/Issued states, version history and margin warnings | Separate internal approval and customer acceptance, named authority, amendment reason and evidence. Decide authority/thresholds before enforcing them; keep prior signed revisions available |
| Installment invoices | Independent amounts/free text, source reference and transactional ceilings | Editable milestone billing plan; booking/delivery/completion installments and billed/remaining visibility. Preserve the current 50% confirmation / 50% within 14 days default unless changed by the company |
| Receipts and settlement | Partial receipts, cash plus withholding credits, separate payment status | Payment evidence, certificate tracking and reconciliation review. Actual payment date can precede receipt preparation; do not infer received certificates from calculated withholding |
| Attachments | Signature images only | Versioned proposal, PO/agreement and supporting evidence with authenticated access, file validation and complete backup/restore coverage; no anonymous customer sharing without an approved access model |
| Operations and reports | Document library, audit history and Pricing estimates | Follow-up/expiry, confirmed project schedule, billing due/overdue and collection reports. Label estimates separately from actual cost/profit and distinguish delivery responsibilities |
| Settings and permissions | ADMIN/USER and protected bootstrap admin | Company-selected approver/accounting/operations permissions and settings with audit history and backup scope; preserve current access during migration and verify disabled users |
| Accounting handoff | Q/Invoice/Receipt and CSV export | Defined handoff to the company's accounting process/PEAK if selected. Chart of accounts, formal tax invoice/e-Tax, GL and tax filings are not currently implemented |
| Cross-system coordination | No verified integration with other OPTIMA applications | Common project/reference IDs and approved data exchange with TimeBloc, Reimbursement and Survey Studio; inspect their actual source/authentication before claiming compatibility |

## Implementation order

1. **Release infrastructure first.** Resolve current migration execution/state, verify the real identity gateway, deploy a checked candidate and complete company UAT. Avoid accumulating another large release before this gate passes.
2. **Master data and snapshots.** Customer/service/project records, stable identities, duplicate validation, archive rather than accidental deletion, revision snapshots and complete recovery tests. Master edits must not rewrite issued documents.
3. **Approval and commercial acceptance.** Keep approval authority separate from access role and customer agreement. Record who approved which exact revision; changes after approval require an explicit amendment flow.
4. **Billing and delivery.** Milestone plans, invoice/receipt balances, payment/certificate evidence, delivery status and follow-up. Use accepted scope as the commercial baseline and define amendment/ceiling policy explicitly.
5. **Reporting and integrations.** Quotation pipeline, project delivery, receivables and forecast/actual costs, with clear dates/currencies and permissions; then approved accounting and OPTIMA application integration.

Each increment must first deploy to the selected target environment, then pass real-user workflow and recovery checks. For Apps Script, D1/R2/hosting identity must be replaced with verified Google Workspace storage and the selected email-login flow. The current source cannot simply be pasted into Apps Script. Locking and partial-write recovery must be designed for that platform before financial concurrency is claimed safe.

## Company decisions required for policy-dependent work

- Who may approve quotations, discounts and amendments; what thresholds apply; whether creators may approve their own work.
- Whether accepted scope ceilings follow the pinned accepted revision or a later amendment. The current system pins historical references but checks commercial limits against the current source; do not silently change this policy.
- Which documents the application may issue, which require the accounting system, and who verifies payment/tax evidence.
- Master-data ownership, reporting access, retention/backup frequency and actual recovery responsibility.
- Target production platform and the real authentication examples to reuse. These choices are not invented by copying PEAK defaults.

## Acceptance scenarios

- In-house training with multiple modules, participant materials, trainer/preparation/travel costs and installment payments.
- Consulting/coaching project with milestone amount rows, text-only scope and editable billing terms.
- Public training priced per participant, while keeping each payer's document/customer independent.
- Client PO/branch changes affect future drafts only; old documents and source revision evidence remain intact.
- Concurrent writers, repeated save after a lost response, exceeded payment ceilings, cancellation with active receipts, disabled accounts and corrupted/partial backup sets.
- TH/EN documents, long email/address/scope, ten-million-plus amounts, full-width one-page compression and repeated multi-page letterheads on actual company browsers.

## Primary workflow references

- PEAK quotation workflow: https://www.peakaccount.com/peak-manual/sales-document/create-quote/create-quotation
- PEAK customer contacts: https://www.peakaccount.com/peak-manual/setup-guide/beginning-balances/creating-contacts-beginning-balance-part-2
- PEAK Invoice from Quotation: https://www.peakaccount.com/peak-manual/sales-document/invoice/create-invoice-from-quotation
- PEAK deposit workflow: https://www.peakaccount.com/peak-manual/sales-document/create-deposit-receipt/deposit-receipt-for-pro-plus-package

These are operational references. Company accounting policies and the specific legal/tax treatment still require the company's qualified reviewer.
