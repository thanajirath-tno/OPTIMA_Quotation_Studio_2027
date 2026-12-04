# OPTIMA Quotation Studio

Internal web application for creating, previewing, saving, finding, and printing OPTIMA quotations, invoices and receipts.

## Product behavior

- ChatGPT sign-in and an enrolled application email are required. ADMIN manages access; the protected bootstrap administrator remains available.
- Authorized USER and ADMIN accounts share the document library. Cancellation, recovery, backup and access management require ADMIN.
- Document create, update, and view events are recorded with the signed-in user identity.
- Item-level percentage discounts and a document-level fixed discount are supported.
- Prices can be entered either excluding VAT or including VAT.
- OPTIMA signature images are stored separately from structured document data.
- The editor and document preview scroll independently on desktop and collapse to a mobile-friendly single column.

## Operations and release acceptance

- [Operations and recovery](public/docs/OPERATIONS_AND_RECOVERY.md)
- [Real-browser and PDF acceptance gate](public/docs/BROWSER_PDF_ACCEPTANCE.md)
- [Phase D–E change record and cleanup evidence](public/docs/PHASE_D_E_CHANGE_RECORD.md)

This candidate is not production-certified without the actual-browser/PDF gate. Per-file export/restore limits remain bounded. Larger data uses a consistent multi-part snapshot bundle (up to 100,000 rows, subject to plan and part size limits), restored sequentially with retry-safe skipping of identical records. Each part is atomic; the entire bundle is not one transaction. v3 includes application user roles/active state, legacy sequences and SHA-256 entry checksums. v2 remains readable but cannot recover permissions it never contained. Hosting permissions and login sessions require separate recovery.

Issued source references pin their original saved revision. Child financial fields remain independent; older unpinned records are not retroactively assigned historical revisions.

## Data

- `documents` stores searchable metadata and the complete structured document payload.
- `audit_logs` stores the document activity trail.
- `document_revisions` stores immutable previous versions.
- `app_users` stores application roles and active/disabled access.
- `document_sequences` retains legacy sequence data; new number suffixes are entered by users.
- No SQL/D1 runtime binding; records use R2.
- R2 binding: `BUCKET`

Record shapes are defined in `db/schema.ts`; historical SQL code is retained in `legacy/` only.

## Development

Use the Sites workflow for dependency installation, build, preview, and deployment. The deployable Cloudflare Worker is generated under `dist/server/`.

Shared customer/service master, project/PO metadata, independent draft copies and document filters are implemented in the Site Phase A/C release. Admin Settings contains live capacity checks, a durable pending view-audit queue and recovery-mode controls. See docs/qa/2026-11-09/phase-a-c.md for scope and verification boundaries.
