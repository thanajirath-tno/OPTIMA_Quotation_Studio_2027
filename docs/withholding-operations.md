# Withholding tax / 50 Tawi operations

Scope: Thai domestic THB service payment certificates and customer-certificate tracking. The module is Admin-only on both UI and API. It uses a separate R2 record collection and never writes a Quotation, Invoice or Receipt.

## Outgoing certificates

1. Open **50 ทวิ** and choose **Issue certificates**. Company details and signatory start from company Settings; verify their current registered values.
2. Enter the actual recipient name, registered address and 13-digit taxpayer ID. Enter the actual payment date, description and income before VAT. For gross-up continuously, the input is the agreed net income before VAT. When manually entering tax, input the actual certified income including tax borne by payer.
3. Accounting selects the appropriate income category, rate, filing form and treatment. A zero initial rate is deliberate: the app does not classify every trainer/supplier payment as 3%. Category 5 supports a user-verified fixed rate; categories 2 and 6 and payer-bears-once/other treatments require accounting-verified actual tax. This module does not calculate progressive payroll or dividend tax.
4. Enter an accounting review note, signatory and actual-payment confirmation, then **Save**. **Review and approve** validates taxpayer checksums, dates, money, tax treatment and a real generated PDF layout. This is an Admin approval, not an enforced separate-person/Vincent-only approval.
5. **Issue certificate** allocates WHT-YYYYMM-00001 independently of sales numbering. Approved money is immutable. Download PDF: recipient copies 1 and 2, company copy, and a payment annex for each copy (six A4 pages). Sign the provided signature area before delivery; a typed name is not an inserted signature image.
6. If an original was damaged/lost, record the reason and issue a replacement. For incorrect financial data, cancel the record and create a corrected draft; do not overwrite an issued certificate. Previously downloaded files cannot be remotely revoked.
7. Record remittance date/reference separately. Issuance does not submit a filing or remit tax to the Revenue Department.

## Certificates from customers

Select an issued Invoice or confirmed Receipt in THB. Customer identity is copied from the selected source; its ID, number and revision are retained internally. Invoice installment expectations are entered manually; Receipt expectations start from its actual recorded installment. Total non-cancelled tracking allocations cannot exceed that Receipt's withholding tax.

Save an expectation as OPEN. On receipt, enter certificate number/date, payer taxpayer ID, certified income and tax, then attach a valid PDF/PNG/JPEG up to 2 MB. The module derives RECEIVED when the amounts and payer ID match; otherwise MISMATCH. It never changes the source document or payment ledger.

## Backup and recovery

Complete and multi-part backups contain withholding.jsonl, including original attachment bytes, lifecycle and review history. Older backups without this optional table remain compatible. Multi-part export stores checksummed immutable tax-record snapshots; editing a record after capture does not change the captured set. Restore rejects conflicting IDs/numbers instead of overwriting current certificates. Restore sales documents before incoming tracking records; generated multi-part sets already use this order. The existing recovery lock and write-pause process apply.

The existing R2 record-store limit remains 32 MiB / 100,000 records, including attachment base64. Monitor Storage Health and export complete backups; this feature does not remove that capacity limit. Up to 10 payments per certificate are accepted; approval refuses text that cannot fit the official form/annex instead of silently clipping it. Split overly long payments across certificates as needed.

## Official references

- Revenue Department 13-digit certificate form: https://www.rd.go.th/fileadmin/tax_pdf/withhold/approve_wh3_081156.pdf
- Revenue Department guidance on certificate copies, timing and replacements: https://www.rd.go.th/fileadmin/images/image_law/images/guide100248.pdf
- The bundled form is the RD's original vector PDF. Interactive fields, scripts and original duplicate copy headings are removed when producing the output. Noto Sans Thai font license is included in public/assets/wht/FONT-LICENSE.txt.
