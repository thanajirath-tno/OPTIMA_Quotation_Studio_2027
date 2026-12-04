# Implementation index: paths relative to reference-source/
ชื่อด้านล่างสกัดจากไฟล์จริง ใช้เปิดเฉพาะส่วนที่เกี่ยวข้องกับปัญหา ดู request shape, validation และสิทธิ์ที่ handler แต่ละตัว

| Route | Methods | Handler |
|---|---|---|
| /api/audit-logs | GET | app/api/audit-logs/route.ts |
| /api/backup/bundles | POST, GET, DELETE | app/api/backup/bundles/route.ts |
| /api/backup | GET, POST | app/api/backup/route.ts |
| /api/directory | GET, POST | app/api/directory/route.ts |
| /api/documents/[id]/reconciliation | GET | app/api/documents/[id]/reconciliation/route.ts |
| /api/documents/[id]/revisions | GET | app/api/documents/[id]/revisions/route.ts |
| /api/documents/[id] | GET, DELETE, PATCH | app/api/documents/[id]/route.ts |
| /api/documents | GET, POST | app/api/documents/route.ts |
| /api/export | GET | app/api/export/route.ts |
| /api/profile | GET, POST | app/api/profile/route.ts |
| /api/recovery | GET, POST | app/api/recovery/route.ts |
| /api/settings | GET, POST | app/api/settings/route.ts |
| /api/signatures/[key] | GET | app/api/signatures/[key]/route.ts |
| /api/signatures | POST | app/api/signatures/route.ts |
| /api/storage-status | GET, POST | app/api/storage-status/route.ts |
| /api/users | GET, POST | app/api/users/route.ts |
| /api/withholding/print | GET | app/api/withholding/print/route.ts |
| /api/withholding | GET, POST | app/api/withholding/route.ts |

## Components and logic (functions and named exports)
- **app/access-manager.tsx**: AccessManager, load, cancel, save
- **app/activity-view.tsx**: ActivityView
- **app/backup-download.tsx**: saveFile, BackupDownload
- **app/backup-restore.tsx**: BackupRestore
- **app/business-directory.tsx**: DirectoryPicker, BusinessDirectoryPanel, load, save, DirectoryActions
- **app/error.tsx**: ErrorPage
- **app/issuer-profile.tsx**: IssuerProfileForm, save
- **app/layout.tsx**: RootLayout
- **app/loading.tsx**: Loading
- **app/number-input.tsx**: NumberInput
- **app/page.tsx**: dynamic, generateMetadata, Home
- **app/pricing-calculator.tsx**: PricingCalculator, PricingCard, PricingField, PricingNumberInput, PricingRow, PricingKpi, Scenario
- **app/rich-text-editor.tsx**: RichEditingDisabled, RichTextEditor
- **app/rich-text-surface.tsx**: richExtensions, RichTextSurface
- **app/rich-text-view.tsx**: render, RichTextView
- **app/settings-panel.tsx**: SettingsPanel, save
- **app/signature-size-control.tsx**: SignatureSizeControl
- **app/site-gate.tsx**: SiteGate
- **app/source-document-picker.tsx**: SourceDocumentPicker
- **app/storage-status.tsx**: StorageStatus, load, finish, retryActivity
- **app/studio-login.tsx**: Tagline, StudioLogin
- **app/withholding-panel.tsx**: WithholdingPanel, start, open, source, save, attach, evidence
- **app/workspace-datetime.tsx**: WorkspaceDateTime
- **app/workspace-ui.tsx**: EditorNavigation, CompactItem, FoldSection
- **app/workspace.tsx**: termsLabel, normalizeState, stableFingerprint, money, quantity, dateText, typeLabel, secondaryDateLabel, Field, QuotationItemFields, tabRecoveryKey, readDraft, restoreDraft, restoreRegistry, restoreSavedSnapshots, restorePricingDraft, restoreTypeDrafts, Workspace, WorkspaceApp, useProfile, useDefaults, useCompany, printDocument, revealEditorField, useReceiptSource, saveDocument, openDocument, duplicateDocument, confirmCancelDocument, restoreDocument, changeType, importInvoiceScope, signature, removeSignature, createFromPricing, goToPricing, startNewDocument, loadRevisionHistory, selectRevision, signOut, ItemInsertAction, FormSection, DocumentHeader, DocumentMeta, ProgramTitle, DocumentPricePair, QuotationItemsTable, ItemsTable, DocumentClosing, DocumentPreview
- **lib/activity-filter.ts**: activityPredicate
- **lib/api-read.ts**: readApiJson, postApiJson
- **lib/authorization.ts**: BOOTSTRAP_ADMIN, normalizedEmail, accessRole, isAdmin, getAllowedUser
- **lib/backup-archive.ts**: createBackupArchive
- **lib/backup-policy.ts**: BACKUP_FORMAT, LEGACY_BACKUP_FORMAT, BACKUP_LIMITS, SIGNATURE_KEY, checkBackupRecords, boundedRequestBytes, backupDigest
- **lib/backup-set.ts**: inspectBackupSet
- **lib/backup-validation.ts**: onlyFields, payload, validateBackupRows, sameStoredRecord
- **lib/business-directory.ts**: emptyDirectory, validDirectory, customerFields, serviceItem
- **lib/document-copy.ts**: duplicateDocumentDraft
- **lib/document-items.ts**: text, monetaryNumber, validDocumentDate, normalizeDocumentItems
- **lib/document-list.ts**: filterDocumentMetadata
- **lib/document-number.ts**: documentPrefix, documentYearMonth, documentNumberSuffix, composeDocumentNumber, validDocumentNumber
- **lib/document-reference.ts**: captureReference
- **lib/document-validation.ts**: validateDocumentFields, documentDisplayPayload
- **lib/invoice-scope.ts**: compactScope, invoiceItemsFromQuotation
- **lib/issuer-profile.ts**: validIssuerProfile, defaultIssuerFields, quotationContactFields, quotationContacts
- **lib/number-format.ts**: formatInputNumber, formatNumberDraft, boundedNumber
- **lib/payment-guard-errors.ts**: paymentGuardError
- **lib/payment-workflow.ts**: paymentDocumentDates, secondaryDocumentDate, receiptNeedsReference, receiptPaymentError, sourceIsIssued
- **lib/pricing-calculator-state.ts**: validQuotationDiscountContext, blankPricingValues, pricingCalculationItems, pricingDocumentDiscount, pricingValuesFromQuotation, pricingDraftFromValues
- **lib/pricing.ts**: isComplimentary, complimentaryLabel, roundMoney, fraction, grossCents, reverseDiscountPercent, netCents, calculateDocumentDiscount, calculateExactPricing, calculateLineGross, calculateLineAmount, calculatePricing
- **lib/print-assets.ts**: waitForPrintAssets
- **lib/quotation-price-display.ts**: quotationPricePairs
- **lib/reconciliation.ts**: issuedRecord, recordedBeforeVatMinor, paymentSummary
- **lib/request-input.ts**: readJsonObject, requestInputResponse
- **lib/restore-payments.ts**: validateRestorePayments
- **lib/rich-text.ts**: richPlain, plainRich, validRichDoc, matchingRich, hasRichFormatting, validateRichFields, richSpacing, richParagraphStyle
- **lib/settings.ts**: validDocumentDefaults, validCompanySettings
- **lib/signature-image.ts**: validSignatureImage
- **lib/signature-size.ts**: SIGNATURE_SCALE_MIN, SIGNATURE_SCALE_MAX, SIGNATURE_SCALE_DEFAULT, signatureScale, validSignatureScale, signatureImageSize
- **lib/startup.ts**: withStartupDeadline
- **lib/storage-health.ts**: STORAGE_LIMITS, storageHealth
- **lib/view-audit.ts**: VIEW_AUDIT_PREFIX, persist, recordViewInBackground, pendingViewAudits, retryViewAudits, requireNoPendingViewAudits
- **lib/withholding-assets.ts**: withholdingAssets
- **lib/withholding-pdf.ts**: thaiBaht, createWhtPdf
- **lib/withholding.ts**: todayBangkok, minor, whtLineTotals, whtTotals, validTaxId, validEvidence, validateWht, readyToIssue, incomingStatus, blankWht, validateWhtRows
- **lib/workspace-drafts.ts**: createDraftRegistry, rememberDraft, activateDraft, findFamilyDraft
