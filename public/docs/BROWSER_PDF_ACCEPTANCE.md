# Browser and PDF Acceptance — Release Gate

Status: Native Chromium PDF and local browser recovery coverage PASS on 13 October 2026; the broader Safari/OS-print-dialog/hosting-login matrix remains NOT RUN. Evidence: `docs/qa/2026-10-13/NATIVE_BROWSER.md` and its native-browser PDFs/JSON/screenshots. 42 PDFs / 66 pages cover all three document types, both languages, fit/multi-page, 100-line scopes, high amounts and 375 px PDF preparation. Browser recovery of 1,146 records from 19 ZIPs into a clean target passed. Automated SQLite/API/JSDOM checks remain supporting evidence only. The earlier Cloud Browser observations in RESULTS.md describe a previous verification boundary, superseded for these native Chromium scenarios.

Follow-up: actual workerd/Miniflare D1/R2 API recovery passed for 1,065 records across 20 ZIP parts, including active ADMIN/USER and disabled access, historical revisions and signature bytes. See `docs/qa/2026-10-13/RECOVERY_RUNTIME.md` and its machine-generated JSON. This closes the runtime evidence gap, not the interactive browser recovery or native PDF gate. Client preflight now rejects cross-part duplicate records and a later part exceeding shared limits before sending any restore request.

## Setup

Use a separate test environment with the same code and migrations, fictitious clients, authorised USER and ADMIN accounts, and the actual OPTIMA logo/fonts. Do not add synthetic documents/users or run restore experiments in Production. Record browser/OS version, viewport, zoom, release commit and test date. The user authorised Cloud Browser as the alternate QA path. It provides Chrome DOM/UI testing, but no documented native print-to-PDF or Safari capability. The local preview also lacks the hosting sign-in dispatcher; the temporary local QA harness uses simulated identity and must not be packaged or mistaken for authentication evidence.

Test PC Chrome/Edge and the browser(s) the company actually uses; iPhone Safari; and iPad Safari. Use representative desktop, 768 px tablet and 320/375/390 px mobile CSS widths. Include 200% zoom, keyboard and touch. One successful desktop run is not evidence for Safari printing.

## Functional scenarios

| Area | Required checks | Evidence |
| --- | --- | --- |
| Access | Bootstrap admin, enrolled USER, enrolled ADMIN, disabled and unknown email; sign-out; authenticated API gate; staff cannot manage/cancel/restore | Screenshots and actual session result |
| Pricing | Fresh sign-in blank; refresh retains current session; comma input/edit cursor/decimals; optional blanks; fractional quantities; Include/Exclude VAT; create Quotation | Entered values and saved totals |
| Documents | Create/open/save each type; duplicate number; retry; stale writer; new document; type switches across two unrelated families; refresh dirty inactive drafts; missing source | Original and resulting IDs/revisions/payloads |
| Invoice/Receipt | Optional discount; Amount/Quantity/Text; partial payment free text; multiple receipts; cash/withholding/outstanding; Draft excluded; over-limit issue rejected; cancel/restore policies | Calculated examples and saved records |
| Source revision | Issue linked Invoice, amend Quotation, reopen Invoice and confirm pinned revision unchanged; issue Receipt and check Invoice pin; legacy warning | Before/after pins and source history |
| Backup | v3 standalone and multi-part snapshot download/restore in isolated target; >1,000 rows; verify saved files, reject incomplete/mixed/corrupt sets, resume partial recovery, discard snapshot; active/disabled/admin permissions; signatures; v2 warning; corrupted ZIP; conflicting document/user/history; limits | Snapshot counts and recovery report |
| UI | Language actions, top/bottom menu, tabs, item reorder, date fields, dialog focus/Escape, every button reachable, no obscured fields or overlapping controls | Desktop/tablet/mobile screenshots |

## PDF matrix

Run each of Quotation, Invoice and Receipt in both TH and EN, both layout modes, with all scenarios below. Save every resulting PDF and compare the on-screen form against the entire extracted/visible PDF. The fact a print dialog opens is not a pass.

| Content scenario | Required result |
| --- | --- |
| Short, one item | All letterhead, client/issuer, dates, amounts, terms, signature/footer present |
| Long 2–3 page scope | All item descriptions and intentional line breaks retained; repeated letterhead and table headings; no clipped or overlapping rows/header |
| Long individual description/address/email | Thai combining marks clear; wrapped email remains complete; no missing suffix or cut-off text |
| 10,000,000.00 and 99,999,999.99 amounts | Amount and summary widths fit; no truncation, unintended wrapping or neighboring overlap |
| Hide Discount + Full price | Only the table presentation changes; summary discounts and totals remain correct; Amount has no parenthetical qualifier |
| Hide Discount + Net price | Same real totals, displayed row amounts after discount |
| VAT included/excluded + withholding on/off | Independent invoice/receipt amounts and tax basis agree with saved figures |
| Extremely long fit request | Readability guard prevents an unusable single-page result; multi-page path stays available |
| Cold font/image cache and failed asset | Loaded fonts/logos/signatures are complete; failed assets stop print preparation with an error |

For every PDF verify physical A4 dimensions, actual page count, balanced left/right margins, no inward width squeeze, no blank extra page, no lost final footer/signature and text sharpness at 100% and 200%. Check both app-selected layout modes and document browser print settings (margins, scale, backgrounds, browser headers/footers). Record which settings are supported. Test direct Ctrl/Cmd+P separately; do not assume it runs the app layout selection.

## Sign-off

Release commit: __________ Browser/OS matrix: __________

Functional evidence: __________ PDF files: __________ Recovery evidence: __________

Known failures/limitations: __________

Reviewer: __________ Date: __________ Result: PASS / FAIL / NOT RUN

Any missing actual-browser evidence leaves this gate NOT RUN. Any failed required scenario leaves it FAIL; do not label the release Stable or deploy a production-certified release until failures are repaired and retested.
