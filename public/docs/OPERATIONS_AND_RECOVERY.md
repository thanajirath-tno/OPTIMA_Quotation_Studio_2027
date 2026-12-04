# OPTIMA Quotation Studio — Operations and Recovery

Active storage: R2-only records after the October 2026 cutover. See R2_STORAGE_RECOVERY.md for private chunk/checkpoint operations. Native Chromium acceptance covers the recorded document, backup/restore and viewport cases; actual staff sign-in, Safari and physical print dialogs require separate checks.

## Access and responsibilities

The Site uses ChatGPT sign-in and an application email allowlist. It does not use Apps Script, Google Sheets or an email OTP login. Authorized USER and ADMIN accounts share the document library. Only ADMIN can manage user access, export complete backups, cancel documents and restore them. Enrol an actual staff email before asking that staff member to sign in. Disabling application access does not delete documents.

The existing protected bootstrap administrator remains available. Its configuration is recorded in the backup manifest; restoring a backup cannot demote or disable it. Hosting audience/owner/editor settings belong to Sites and must be checked separately during recovery. Authentication sessions and login tokens are never backed up.

Assign a named company administrator for access, an accounting reviewer for financial documents and a backup custodian. Store backups in a company-controlled location with restricted access: they contain client details, signatures and user permissions. Set backup frequency and retention through the company's actual policy; this release does not schedule backups or enforce a retention policy.

## Daily workflow

1. Sign in with an enrolled email. Fresh sign-out/sign-in clears standalone Pricing inputs; saved records remain available. Account-scoped document drafts may be recovered on the same browser. Browser drafts are not cross-device backups.
2. Calculate pricing or open a saved Quotation. Complete client and issuer information, check dates, multiline scope, VAT mode and totals. Quantity values may include decimals; integer quantities print without forced decimals.
3. Save the Quotation as Draft while preparing it. Select Issued when it is ready for delivery. Document numbers use QT/IN/RE-YYYYMM plus a user-entered numeric suffix. A duplicate number is rejected. Editing a saved document creates a revision; a stale writer is rejected rather than overwriting another user's work.
4. Create an Invoice for the actual installment. Item modes are Quantity, Amount and Text. Amount uses the entered service charge; Text contributes no money. Discount is optional. Billing details are free text. Linking a Quotation does not copy or alter the entered installment amount.
5. Create a Receipt for the actual payment against its Invoice. Enter the service amount before VAT in Exclude VAT mode, or the amount including VAT in Include VAT mode. Do not enter net bank cash as the service amount: withholding is deducted separately. Confirm payment date, method and reference with the actual payment evidence.
6. Verify the Invoice payment reconciliation. Only issued/paid receipts count; Draft and Cancelled receipts do not. Settlement is cash plus recorded withholding credit. Unpaid/Partially paid/Fully paid is separate from the document's status; the Invoice status is not automatically changed to Paid. The displayed figures are based on saved documents, not unsaved edits or bank reconciliation.

Invoice totals may not exceed their source Quotation when issued. Receipt service and VAT-inclusive totals may not exceed their source Invoice when issued. Drafts can exceed these limits with a warning, but must be corrected before issue. Cancel active Receipts explicitly before cancelling their Invoice; even a Draft Receipt blocks cancellation. There is no cascading cancellation. Invoice number/customer/currency changes that would invalidate active Receipts are blocked.

Quotation, Invoice and Receipt remain independent documents. Switching tabs preserves their own drafts; it is not a synchronization command. Cancelling or editing one does not rewrite the other documents.

## Source revision references

Newly issued linked documents record a server-owned source snapshot: source ID, revision, document number, saved status, issue date, customer, currency and recorded totals. Receipt references include the actual saved Invoice revision; its linked Quotation snapshot follows the Invoice's original pinned Quotation where available. These snapshots are reference evidence and never overwrite child-document amounts.

Once issued, reference selections are fixed. To use another source, prepare a new document; do not silently relink an issued document. Subsequent source edits do not change the pinned revision or reference number. The editor shows the pinned source revision. Switching to a source tab opens its current working version, not automatically its historical pinned version. Use that source document's revision history to review the pinned version.

Legacy issued documents without recorded source revisions retain their original references and show a warning. The application does not infer which historical revision they used. The commercial amount guards still check the currently stored source ceiling; the reference snapshot does not authorize exceeding that ceiling.

## PDF preparation and review

Use the application's Print / PDF button. Choose Fit to one page or Arrange across pages. Extremely long content is rejected for a single page if the resulting type would be too small. Loading failures for document fonts/images stop print preparation instead of silently printing without a logo/signature. Retry after the assets load.

Use A4 portrait. Review the preview in the actual browser before saving. Verify all details, the signature and the last footer. For multiple pages check the repeated letterhead, table headings, no cut-off content, no overlapping header/body and correct totals. Check text selection in the resulting PDF and both Thai/English glyphs. Browser print options can change margins, scale, background rendering and browser-generated headers/footers; they require acceptance testing in each supported browser. Direct browser Ctrl/Cmd+P is not a substitute for testing the application's two layout choices.

The candidate passed the recorded native Chromium PDF and local Browser workflow checks described in BROWSER_PDF_ACCEPTANCE.md (42 PDFs / 66 pages, including mobile viewports and 100-line descriptions). This is not a certification of Safari, every OS print dialog or the hosting sign-in gateway. Automated DOM tests alone cannot establish print geometry, legibility or physical page count. Review output in the company's actual print environment before sending a customer document.

## Complete backup

1. Open Authorized users as ADMIN, or use Complete backup from All Documents.
2. Select Complete backup ZIP. The application validates the snapshot before enabling a successful download. An error is displayed in place; an error JSON response is not downloaded as a ZIP.
3. Keep the ZIP intact. v3 contains documents.jsonl, revisions.jsonl, audit.jsonl, users.jsonl, sequences.jsonl, referenced signature assets and manifest.json. Users include ADMIN/USER roles and active/disabled flags. Sequences preserve legacy sequence data; they do not change manual suffix numbering. The manifest lists counts, file sizes and SHA-256 checksums. Checksums detect corruption, not proof of trust from an external sender.
4. Record the filename, date, source release and counts. Test recovery into a separate environment before treating the backup as operationally proven.

Per-part export/restore boundaries: 32 MiB ZIP, 48 MiB expanded files, 8 MiB JSONL table data, 1,000 total rows across the five tables and at most 3,000 ZIP entries. Each signature is at most 1.5 MiB. The same limits are used for export and restore; an oversized export stops before offering a file. Do not delete audit/revision history to meet them. Larger datasets automatically use a multi-part bundle from one captured snapshot. The bundle supports up to 50,000 total rows and 24 MiB of conservatively estimated and serialized snapshot metadata; each part remains within the per-part limits. Download every numbered ZIP, retain them together, and select the complete set for recovery. A checkmark means the browser download was initiated, not that the file was saved successfully. The snapshot can be read by its creating ADMIN for 24 hours; after expiry it is inaccessible. Close and delete the temporary snapshot explicitly after all files are verified. Expiry does not itself physically delete the R2 object.

Documents are exported in Quotation → Invoice → Receipt order, followed by historical revisions, access, sequences and audit logs. Captured document versions remain consistent even when they are amended later: the exporter uses the immutable historical payload plus the captured metadata. User roles and sequence values are captured directly. Later rows are not added to an existing bundle.

A v2 backup remains supported but lacks application user access and sequence scope. The restore preview identifies that limitation. Hosting permissions, repository history, runtime bindings and authentication sessions are outside both ZIP formats.

## Preview and restore

Use a separate test environment first. A production restore adds missing data and may re-enable access from missing access records, including ADMIN accounts; it is a consequential administrator operation.

1. Confirm the target Site and retain a current target backup. Verify the existing BUCKET binding, d1=null, current code release, verified record manifest, hosting audience and bootstrap access.
2. Select the trusted standalone ZIP, or every numbered ZIP of one bundle, in Authorized users → Backup and restore. Do not mix sets or omit parts.
3. Select Validate and restore backup set. The client checks every file checksum and the complete bundle identity, part count, record count and user counts before any restore. It also rejects duplicate document IDs/numbers, revision IDs/versions, activity IDs, user emails and sequence keys across the set, and validates each part's record and structured-data limits before the first write. Review the confirmation including user/admin counts. Missing, mixed, duplicate or corrupted parts are rejected. Before each part is written, the server independently previews and revalidates its data, current collisions, references, signature assets and payment caps.
4. Confirm only if those counts and restored privileges are intended. Apply rereads and validates the file and current data; preview is not a guarantee that nothing changed afterward.
5. Existing document/history/activity records are never overwritten. Existing user role or active-state conflicts are rejected; resolve them explicitly through access management, then rerun preview. New parents are inserted before Invoice/Receipt children. Record inserts, user inserts and the audit event publish through one conditional R2 manifest commit per part. The complete bundle is deliberately not one atomic commit: if a later part fails, earlier committed parts remain. Stop after current part stops before the next write; leaving this view stops later parts. An already submitted part may still commit. The UI reports how many completed. Correct the explicit conflict and reselect the same complete set to resume; identical existing records are skipped. Never describe a partially restored bundle as complete. Additional BACKUP_RESTORED audit events reflect the recovery attempts and are not original source activity.
6. Signature assets are validated first. Existing assets with conflicting bytes are rejected and existing asset metadata is retained. New assets are uploaded before the record commit. A later record commit failure can leave unreferenced assets in storage; no record partial restore is committed. Preserve them until a reviewed asset audit establishes they are unused. Do not delete assets merely because one restore failed.
7. After success, refresh access and documents. Compare counts and key document payloads/totals. Open an original Quotation, an installment Invoice and its Receipt; check revision history, pinned references, reconciliation and signatures. Run the PDF checks. Save the recovery evidence and failure/success audit records.

Cancelled source Invoices or historical issued over-limit payments can be rejected by the approved payment guards. Do not bypass the guards, renumber history, change stored totals or promote historical Drafts simply to make a restore pass. Preserve the original file and investigate in a separate recovery environment.

## Large-data and infrastructure recovery

Above the 50,000-row/24 MiB snapshot-metadata bundle limits, stop the in-app backup/restore procedure. Arrange an authorized R2 manifest, referenced chunks/checkpoint and signature recovery through the Site owner. Verify capability availability and privileges before promising a provider recovery; this guide does not assume Cloudflare account credentials are available to the operator.

R2 recovery requires an authorized provider operation; do not assume a Cloudflare dashboard is available through Sites. Pause writers, verify a chosen checkpoint and every referenced chunk and signature, then conditionally publish the recovered manifest. Retain application source, hosting/access configuration and assets separately. Do not perform a destructive Production restore during acceptance testing.

## Deployment and rollback

Deploy the archive-backed release through the supported Sites workflow. Preserve the existing Site ID, audience and BUCKET binding. The active d1 binding must remain null. Obtain real-browser/PDF acceptance before declaring the release Stable.

The R2-only deployment contains no SQL migrations. Worker rollback does not roll back financial records. Roll back only to code compatible with the R2 record format and current financial guards. Do not deploy the old maintenance bridge after users resume R2 writes: it could replace newer records with the old SQL snapshot. Preserve historical SQL source as evidence without executing it. Record source commit, saved version and deployment result.

## Incident handling

- Save conflict: preserve the draft, open the latest saved version, compare and explicitly reapply intended edits. Do not force a revision number or overwrite a different user's save.
- Missing linked source: do not substitute another document. Check archive/history and the exact saved reference.
- Backup failure: retain source data, capture the error, check limits/assets and recovery support. CSV is a report export, not a full backup.
- Restore failure: no record partial restore is committed within the failed part; completed earlier parts remain; retain the file and error, check conflicts/policy and possible unreferenced uploaded assets. Re-preview after a deliberate fix.
- Unknown-owner old browser draft: retain it until the owner is verified; do not auto-import it into another account.
- Financial mismatch: compare original signed documents and actual payment evidence with accounting. Recorded withholding credit is not evidence that a withholding certificate has been received.

## Technical references

- W3C WCAG 2.2: https://www.w3.org/TR/WCAG22/
- W3C CSS Paged Media: https://www.w3.org/TR/css-page-3/ (specification; support must be tested in actual browsers).
- Cloudflare R2 Workers API and conditional writes: https://developers.cloudflare.com/r2/api/workers/workers-api-reference/
- Cloudflare R2 consistency: https://developers.cloudflare.com/r2/reference/consistency/
- Thai Revenue Department, service withholding tax basis: https://rd.go.th/25048.html (specific ruling; confirm the actual payer/service circumstances with accounting).

## R2 record storage update

After the SQL-free cutover, follow `R2_STORAGE_RECOVERY.md` for the active storage architecture and provider recovery. Historical D1 instructions in earlier release records describe the previous implementation; do not apply SQL migrations to the R2-only application.

## Issuer defaults (15 October 2026)

In Create Document, open **Document Issuer → My issuer profile**. Set your name, position and phone once, then choose **Save my profile**. The profile belongs to your authenticated email, is available across devices, and is included with user records in a complete backup. New blank documents use it automatically; saved documents retain their own issuer fields. New document signatory defaults are Vincent Pourre / Managing Director. These remain editable in each document.

Invoice **Import quotation details** now explicitly copies customer/contact and issuer details as well as the editable course scope. Review the confirmation: Invoice line amounts, quantity display and discounts are reset for manual installment entry. The source Quotation remains unchanged. Its saved prices are not copied into the Invoice.

## Settings (15 October 2026)

Open **Settings / ตั้งค่า** in the main navigation.

1. **Issuer profile:** enter your name, position and phone, then save. The read-only email is your authenticated Login email. Each account manages its own profile.
2. **Document defaults:** save your preferred document language, currency, entered-price VAT mode and quotation payment terms. Invoice and Receipt billing/payment descriptions remain document-specific.
3. **Company and signatory:** all authorized users can view the bilingual company information. Only administrators can save changes. Vincent Pourre / Managing Director remains the initial signatory default.
4. **Users and access:** administrators manage authorized accounts using the existing role and activation controls.
5. **Backup and restore:** administrators use the existing complete ZIP / multipart backup tools and recovery procedure.

Settings saves affect newly created documents only. Current drafts, previously saved documents and historical revisions retain their own values. New documents include a company-information snapshot; older documents retain the original built-in letterhead. A document-specific edit does not update the account defaults or another document. A quotation converted to an invoice or receipt remains independent.

The calculator's explicitly entered prices, currency and VAT mode take precedence when transferred to a new quotation. Linked financial documents retain their source currency constraints. Settings do not change tax rates, calculation formulas or document-number rules.

Profile, personal defaults and company settings are included in complete backups. Restore remains additive: existing accounts/settings are preserved; it does not silently roll them back to older values. For recovery onto a clean store, restore the full backup before configuring profiles/settings. Current access conflicts still stop restore, as described above. Never clear business data to bypass a restore conflict.

## Adjusting a document signature

In **Create Document → Terms and Signatories**, upload the OPTIMA signature or open a document that already has one. Use **Signature size** below the upload area: drag the slider or enter a percentage from 50 to 300. **Reset size** returns to 100%, the original signature size. The image keeps its proportions and fits within the signing column. Preview and PDF use the selected size; larger signatures may add document height or require multiple pages. Save the document to retain the size. Each document has its own setting; older documents without this setting retain their original size.

## 31 October 2026 release review

See RELEASE_REVIEW_2026_10_31.md for the verified scope, repairs and remaining device/session checks. New documents use exact decimal/integer-cent arithmetic (calculation version 3); saved versions 1 and 2 retain their original calculations. Issuer-profile failures can be retried in Settings, and a successful profile save restores New Document readiness. Keep the most recently selected signature file and wait until its reading indicator finishes before saving or printing. Read requests that time out preserve the current draft. After an uncertain save response, retry the same unchanged content or reopen the latest saved document before editing further.

## Site Phase A/C — 9 November 2026

Customer master and service library are in Settings. Admins maintain entries; staff copy them explicitly into documents. Archive master entries by disabling availability. Do not edit issued documents to reflect a later master-data change. Service presets match the document currency and Include/Exclude VAT basis; review copied prices. Project/PO/branch are optional descriptive fields. Duplicate as draft always requires a new number and review; it clears signatures and cross-document references.

Storage health shows the live structured-record budget (32 MiB, 100,000 records), warnings at 70%/85%, and pending VIEWED audit events. It does not report total R2 physical storage. Retry queued activity before complete backup. Single-file backup limits are unchanged; multipart snapshots support up to 100,000 records subject to the existing plan/per-part size limits. Above these boundaries, stop and arrange reviewed provider recovery; do not delete history or assume raising a constant makes the store scalable.

Restore now pauses ordinary writes under a persistent recovery lock. If a part fails or the browser closes, reopen Settings and resume the same complete set as the recovery owner. Completed parts remain. The lock is not automatically released on failure. After all parts succeed, storage verification runs before writes reopen. For a stranded session, an Admin must verify the intended complete set and document totals, then use Storage health > Review and finish recovery. Other administrators cannot apply parts under someone else's session. Preserve current access and master data; conflicting current master data requires a clean recovery target, not overwriting live data.

VIEWED logging is asynchronous and independent of reading documents; failed writes remain in the pending activity queue for retry. Changes to financial documents still commit their audit records atomically. JSON document export is informational and is not the complete ZIP backup.
