# Invoice and Receipt alignment

## Operating rules

- A new Invoice or Receipt starts in Draft, using today's Bangkok issue date. An Invoice's due date starts blank; the operator chooses the actual credit term. A Receipt's payment date starts today and remains editable.
- Existing documents retain their recorded dates and calculation versions. `validUntil` remains a compatibility mirror; `dueDate` and `paymentDate` distinguish new payment documents.
- Preparing a draft against a draft source is allowed. First issuance requires the referenced Quotation/Invoice to be Issued (or a historical Paid document). Standalone documents remain supported.
- Invoice payment state comes from confirmed, non-cancelled Receipts. New Invoices cannot be marked Paid manually. Historical Paid Invoices retain that status on ordinary edits.
- To confirm a new Receipt as Paid, enter a positive service value, actual payment date, and payment method. Bank transfer, PromptPay, cheque, and card methods also require a payment reference. The payment date cannot follow the Receipt issue date. Historical Paid Receipts without these metadata fields remain editable without inventing old payment evidence.
- Enter the installment's service amount, before or including VAT according to the chosen price basis. Cash after withholding is calculated separately. No source amount is automatically assigned as the new payment amount.
- Source references and revisions remain internal snapshots at issuance. Source documents and other open drafts are not rewritten by imports or tab switches.

## Editor and document layout

- Payment item tables omit the sequence column. Text-only rows span the complete table. Numeric column widths adapt to quantity, unit price and discount visibility; Amount has dedicated space for eight-digit values.
- Invoice and Receipt have an optional Course / Program title block and existing rich text tools. Older payment documents keep the title hidden unless explicitly enabled.
- Optional discount presentation supports percentage or stacked full and discounted prices, with the full price struck through above the net price in Unit Price and Amount. Summary arithmetic is independent of presentation. Receipt comparison is opt-in.
- Invoice quantity items support an exact net unit price and a derived six-decimal discount, with two-decimal customer-document display. Receipt keeps its existing two-decimal rate precision. Offered/Included remains a Quotation-only facility.
- Source pickers search a bounded page of 100 metadata records. Operators can search all customers and page explicitly. Delayed previous responses cannot replace current search results.
- A Receipt's selected Invoice displays billed, settled and outstanding totals. Use the explicit customer/issuer import button to copy context; entered Receipt descriptions and money remain unchanged. Confirmed saved Receipts, including the current Receipt, are included in displayed balances.

## Storage and recovery compatibility

No SQL, schema migration, bulk record rewrite or production record cleanup is involved. New payment records carry `workflowVersion: 1`. Atomic storage guards recheck first-issuance source state for these records while allowing historical backup records without that flag to retain their old lifecycle data. Existing aggregate billing/receipt caps, compare-and-swap writes, revision protection, cancelled-record checks, authorization and backup validation remain active.

## Verification boundary

Automated coverage includes the real document POST handler, React editor interactions, exact-money calculations, native R2 storage, concurrent financial caps, cancellation, revision snapshots and backup/restore. Browser-exported PDF pagination and font rendering require inspection of actual exported files; DOM/print-template checks alone do not establish that verification.
