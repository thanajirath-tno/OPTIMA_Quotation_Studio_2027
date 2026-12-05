import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

const PAGE_W = 595.28; // A4 width (pt)
const PAGE_H = 841.89; // A4 height (pt)
const MARGIN_X = 46;
const MARGIN_TOP = 48;
const MARGIN_BOTTOM = 48;
const CONTENT_W = PAGE_W - MARGIN_X * 2;

const COLOR = {
  navy: rgb(0.122, 0.22, 0.392), // #1f3864
  crimson: rgb(0.831, 0.11, 0.345), // #d41c58
  ink: rgb(0.118, 0.176, 0.302), // #1e2d4d
  muted: rgb(0.365, 0.42, 0.522), // #5d6b85
  border: rgb(0.85, 0.882, 0.925), // #d9e1ec
  softBg: rgb(0.961, 0.969, 0.984), // #f5f7fb
  calloutBg: rgb(0.992, 0.957, 0.969), // soft crimson tint
  calloutBorder: rgb(0.831, 0.11, 0.345),
  white: rgb(1, 1, 1),
  rowAlt: rgb(0.976, 0.98, 0.992),
};

function sanitizeWinAnsi(text: string): string {
  return text
    .replace(/\u2192/g, "->")
    .replace(/[^\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022]/g, " ");
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const clean = sanitizeWinAnsi(text).trim();
  if (!clean) return [""];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      // Break overly long unspaced tokens (like URLs or env var names) cleanly
      if (font.widthOfTextAtSize(word, size) > maxWidth) {
        let chunk = "";
        for (const ch of word) {
          if (font.widthOfTextAtSize(chunk + ch, size) <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

class BriefWriter {
  pdf: PDFDocument;
  regular: PDFFont;
  bold: PDFFont;
  mono: PDFFont;
  pages: PDFPage[] = [];
  page!: PDFPage;
  y = PAGE_H - MARGIN_TOP;

  constructor(pdf: PDFDocument, regular: PDFFont, bold: PDFFont, mono: PDFFont) {
    this.pdf = pdf;
    this.regular = regular;
    this.bold = bold;
    this.mono = mono;
    this.newPage(true);
  }

  newPage(isCover = false) {
    this.page = this.pdf.addPage([PAGE_W, PAGE_H]);
    this.pages.push(this.page);
    if (isCover) {
      this.y = PAGE_H - 42;
    } else {
      // Running header
      this.page.drawText(
        "OPTIMA QUOTATION STUDIO  |  IT ARCHITECTURE, SECURITY, PDPA & ADMIN BRIEF",
        {
          x: MARGIN_X,
          y: PAGE_H - 34,
          size: 7.5,
          font: this.bold,
          color: COLOR.muted,
        },
      );
      this.page.drawLine({
        start: { x: MARGIN_X, y: PAGE_H - 42 },
        end: { x: PAGE_W - MARGIN_X, y: PAGE_H - 42 },
        thickness: 0.7,
        color: COLOR.border,
      });
      this.y = PAGE_H - MARGIN_TOP - 8;
    }
  }

  ensureSpace(heightNeeded: number) {
    if (this.y - heightNeeded < MARGIN_BOTTOM) {
      this.newPage(false);
    }
  }

  sectionHeading(num: string, title: string) {
    this.ensureSpace(40);
    this.y -= 5;
    // Small crimson accent bar
    this.page.drawRectangle({
      x: MARGIN_X,
      y: this.y - 11,
      width: 3.5,
      height: 14,
      color: COLOR.crimson,
    });
    this.page.drawText(`${num}. ${sanitizeWinAnsi(title)}`, {
      x: MARGIN_X + 10,
      y: this.y - 9.5,
      size: 12.2,
      font: this.bold,
      color: COLOR.navy,
    });
    this.y -= 16;
    this.page.drawLine({
      start: { x: MARGIN_X, y: this.y },
      end: { x: PAGE_W - MARGIN_X, y: this.y },
      thickness: 0.8,
      color: COLOR.border,
    });
    this.y -= 9;
  }

  subHeading(title: string) {
    this.ensureSpace(48);
    this.y -= 2;
    this.page.drawText(sanitizeWinAnsi(title), {
      x: MARGIN_X,
      y: this.y - 9.5,
      size: 10,
      font: this.bold,
      color: COLOR.navy,
    });
    this.y -= 15;
  }

  paragraph(text: string, size = 9.1) {
    const lineHeight = size * 1.4;
    const lines = wrapText(text, this.regular, size, CONTENT_W);
    this.ensureSpace(lines.length * lineHeight + 5);
    for (const line of lines) {
      this.page.drawText(line, {
        x: MARGIN_X,
        y: this.y - size,
        size,
        font: this.regular,
        color: COLOR.ink,
      });
      this.y -= lineHeight;
    }
    this.y -= 3;
  }

  bullet(lead: string, body: string) {
    const size = 8.9;
    const lineHeight = 12.7;
    const indentX = MARGIN_X + 11;
    const maxW = CONTENT_W - 11;
    const leadPrefix = lead ? `${sanitizeWinAnsi(lead)}:` : "";
    const leadW = leadPrefix ? this.bold.widthOfTextAtSize(leadPrefix, size) + 3.5 : 0;

    // Wrap body taking exact bold lead width on first line into account
    const words = sanitizeWinAnsi(body).trim().split(/\s+/).filter(Boolean);
    const bodyLines: string[] = [];
    let current = "";
    let availW = Math.max(40, maxW - leadW);
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (this.regular.widthOfTextAtSize(candidate, size) <= availW) {
        current = candidate;
      } else {
        bodyLines.push(current);
        current = word;
        availW = maxW;
      }
    }
    if (current || bodyLines.length === 0) bodyLines.push(current);

    this.ensureSpace(bodyLines.length * lineHeight + 3);

    // Bullet dot
    this.page.drawCircle({
      x: MARGIN_X + 3.5,
      y: this.y - 5.8,
      size: 1.7,
      color: COLOR.crimson,
    });

    bodyLines.forEach((line, idx) => {
      const baseline = this.y - size;
      if (idx === 0 && leadPrefix) {
        this.page.drawText(leadPrefix, {
          x: indentX,
          y: baseline,
          size,
          font: this.bold,
          color: COLOR.navy,
        });
        if (line) {
          this.page.drawText(line, {
            x: indentX + leadW,
            y: baseline,
            size,
            font: this.regular,
            color: COLOR.ink,
          });
        }
      } else {
        this.page.drawText(line, {
          x: indentX,
          y: baseline,
          size,
          font: this.regular,
          color: COLOR.ink,
        });
      }
      this.y -= lineHeight;
    });
    this.y -= 2.2;
  }

  callout(title: string, body: string) {
    const size = 9.2;
    const lineHeight = 13.5;
    const padX = 12;
    const padY = 10;
    const innerW = CONTENT_W - padX * 2 - 4;
    const lines = wrapText(body, this.regular, size, innerW);
    const boxH = padY * 2 + 15 + lines.length * lineHeight;
    this.ensureSpace(boxH + 8);

    const boxTop = this.y;
    const boxBottom = boxTop - boxH;
    this.page.drawRectangle({
      x: MARGIN_X,
      y: boxBottom,
      width: CONTENT_W,
      height: boxH,
      color: COLOR.calloutBg,
      borderColor: COLOR.border,
      borderWidth: 0.6,
    });
    this.page.drawRectangle({
      x: MARGIN_X,
      y: boxBottom,
      width: 3.5,
      height: boxH,
      color: COLOR.calloutBorder,
    });

    let cursorY = boxTop - padY - 10;
    this.page.drawText(sanitizeWinAnsi(title), {
      x: MARGIN_X + padX + 2,
      y: cursorY,
      size: 9.5,
      font: this.bold,
      color: COLOR.crimson,
    });
    cursorY -= 15;
    for (const line of lines) {
      this.page.drawText(line, {
        x: MARGIN_X + padX + 2,
        y: cursorY,
        size,
        font: this.regular,
        color: COLOR.ink,
      });
      cursorY -= lineHeight;
    }
    this.y = boxBottom - 10;
  }

  table(headers: string[], rows: string[][], colRatios: number[], monoCols: number[] = []) {
    const colWidths = colRatios.map((r) => r * CONTENT_W);
    const padX = 6.5;
    const padY = 4.8;
    const headerSize = 8.2;
    const bodySize = 8.1;
    const lineHeight = 11.1;

    const drawHeader = () => {
      const headerH = 20;
      this.ensureSpace(headerH + 24);
      const top = this.y;
      this.page.drawRectangle({
        x: MARGIN_X,
        y: top - headerH,
        width: CONTENT_W,
        height: headerH,
        color: COLOR.navy,
      });
      let cx = MARGIN_X;
      headers.forEach((h, i) => {
        this.page.drawText(sanitizeWinAnsi(h), {
          x: cx + padX,
          y: top - 14.5,
          size: headerSize,
          font: this.bold,
          color: COLOR.white,
        });
        cx += colWidths[i];
      });
      this.y = top - headerH;
    };

    drawHeader();

    rows.forEach((row, rowIndex) => {
      const wrappedCols = row.map((cell, colIdx) => {
        const font = monoCols.includes(colIdx) ? this.mono : this.regular;
        const size = monoCols.includes(colIdx) ? 7.8 : bodySize;
        return wrapText(cell, font, size, colWidths[colIdx] - padX * 2);
      });
      const maxLines = Math.max(1, ...wrappedCols.map((c) => c.length));
      const rowH = maxLines * lineHeight + padY * 2;

      if (this.y - rowH < MARGIN_BOTTOM) {
        this.newPage(false);
        drawHeader();
      }

      const top = this.y;
      const bottom = top - rowH;
      if (rowIndex % 2 === 1) {
        this.page.drawRectangle({
          x: MARGIN_X,
          y: bottom,
          width: CONTENT_W,
          height: rowH,
          color: COLOR.rowAlt,
        });
      }
      // Row border
      this.page.drawRectangle({
        x: MARGIN_X,
        y: bottom,
        width: CONTENT_W,
        height: rowH,
        borderColor: COLOR.border,
        borderWidth: 0.5,
      });

      let cx = MARGIN_X;
      wrappedCols.forEach((lines, colIdx) => {
        const font = monoCols.includes(colIdx)
          ? this.mono
          : colIdx === 0
            ? this.bold
            : this.regular;
        const size = monoCols.includes(colIdx) ? 7.8 : bodySize;
        let cy = top - padY - size;
        for (const line of lines) {
          this.page.drawText(line, {
            x: cx + padX,
            y: cy,
            size,
            font,
            color: colIdx === 0 ? COLOR.navy : COLOR.ink,
          });
          cy -= lineHeight;
        }
        cx += colWidths[colIdx];
      });

      this.y = bottom;
    });
    this.y -= 10;
  }

  finalizeFooters() {
    const total = this.pages.length;
    this.pages.forEach((p, idx) => {
      p.drawLine({
        start: { x: MARGIN_X, y: 38 },
        end: { x: PAGE_W - MARGIN_X, y: 38 },
        thickness: 0.6,
        color: COLOR.border,
      });
      p.drawText("OPTIMA Consulting Ltd.  |  Internal IT & Compliance Documentation", {
        x: MARGIN_X,
        y: 25,
        size: 7.5,
        font: this.regular,
        color: COLOR.muted,
      });
      const label = `Page ${idx + 1} of ${total}`;
      const w = this.bold.widthOfTextAtSize(label, 7.5);
      p.drawText(label, {
        x: PAGE_W - MARGIN_X - w,
        y: 25,
        size: 7.5,
        font: this.bold,
        color: COLOR.muted,
      });
    });
  }
}

export async function generateItBriefPdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle("OPTIMA Quotation Studio - IT Architecture, Security, PDPA & Admin Governance Brief");
  pdf.setAuthor("OPTIMA Consulting Ltd.");
  pdf.setSubject("IT Hosting, Security Controls, Thailand PDPA Compliance, and Admin Governance");
  pdf.setCreator("OPTIMA Quotation Studio");

  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);

  const w = new BriefWriter(pdf, regular, bold, mono);

  // Top crimson ribbon stripe
  w.page.drawRectangle({
    x: 0,
    y: PAGE_H - 8,
    width: PAGE_W,
    height: 8,
    color: COLOR.crimson,
  });

  // Embed OPTIMA logo if available
  try {
    const logoBytes = await readFile(join(process.cwd(), "public/assets/optima-logo.png"));
    const logoImg = await pdf.embedPng(logoBytes);
    const scale = 30 / logoImg.height;
    const logoW = logoImg.width * scale;
    w.page.drawImage(logoImg, {
      x: MARGIN_X,
      y: w.y - 30,
      width: logoW,
      height: 30,
    });
  } catch {
    w.page.drawText("OPTIMA", {
      x: MARGIN_X,
      y: w.y - 24,
      size: 20,
      font: bold,
      color: COLOR.navy,
    });
  }

  // Right-side classification badge
  const badgeText = "INTERNAL IT REVIEW";
  const badgeW = bold.widthOfTextAtSize(badgeText, 8) + 16;
  w.page.drawRectangle({
    x: PAGE_W - MARGIN_X - badgeW,
    y: w.y - 24,
    width: badgeW,
    height: 18,
    color: COLOR.softBg,
    borderColor: COLOR.border,
    borderWidth: 0.8,
  });
  w.page.drawText(badgeText, {
    x: PAGE_W - MARGIN_X - badgeW + 8,
    y: w.y - 18,
    size: 8,
    font: bold,
    color: COLOR.crimson,
  });

  w.y -= 48;

  // Document Title Block
  w.page.drawText("OPTIMA Quotation Studio", {
    x: MARGIN_X,
    y: w.y - 18,
    size: 20,
    font: bold,
    color: COLOR.navy,
  });
  w.y -= 26;
  w.page.drawText("IT Architecture, Security, PDPA Compliance & Admin Governance Brief", {
    x: MARGIN_X,
    y: w.y - 12,
    size: 12,
    font: bold,
    color: COLOR.crimson,
  });
  w.y -= 22;

  // Metadata summary box
  const metaH = 54;
  w.page.drawRectangle({
    x: MARGIN_X,
    y: w.y - metaH,
    width: CONTENT_W,
    height: metaH,
    color: COLOR.softBg,
    borderColor: COLOR.border,
    borderWidth: 0.7,
  });
  const colMid = MARGIN_X + CONTENT_W / 2 + 6;
  const metaRows: Array<[string, string, string, string]> = [
    ["Application:", "OPTIMA Quotation Studio (Next.js 16)", "Corporate Domain:", "@optima-training.com"],
    ["Modules:", "QT, IN, RE, 50 Tawi, Business Directory", "Initial Admin:", "thanajirath@optima-training.com"],
    ["Hosting:", "Google Cloud Run (asia-east1)", "Auth Provider:", "Google Identity Platform / Firebase Auth"],
  ];
  let my = w.y - 15;
  for (const [k1, v1, k2, v2] of metaRows) {
    w.page.drawText(k1, { x: MARGIN_X + 10, y: my, size: 8.3, font: bold, color: COLOR.navy });
    w.page.drawText(v1, { x: MARGIN_X + 68, y: my, size: 8.3, font: regular, color: COLOR.ink });
    w.page.drawText(k2, { x: colMid, y: my, size: 8.3, font: bold, color: COLOR.navy });
    w.page.drawText(v2, { x: colMid + 82, y: my, size: 8.3, font: regular, color: COLOR.ink });
    my -= 16;
  }
  w.y -= metaH + 14;

  // SECTION 1
  w.sectionHeading("1", "Hosting & Infrastructure Architecture");
  w.subHeading("1.1 Application Runtime & Current Hosting");
  w.bullet(
    "Application Stack",
    "Next.js 16 (React 19, TypeScript) built in standalone Node.js runtime mode with zero third-party client trackers.",
  );
  w.bullet(
    "Current Cloud Hosting",
    "Hosted on Google Cloud Run in the asia-east1 region under GCP project gen-lang-client-0501409307 (published URL pattern: https://ais-pre-dbavu4ymqn27kvpgcxo5ed-85884111659.asia-east1.run.app). Supports clean migration to OPTIMA's corporate GCP project and custom domain (e.g., https://studio.optima-training.com).",
  );
  w.bullet(
    "Authentication Service",
    "Google Cloud Identity Platform / Firebase Authentication configured strictly for corporate Email & Password sign-in (no social login, Google Sign-In, or external OAuth).",
  );

  w.subHeading("1.2 Data Storage Architecture");
  w.bullet(
    "Firestore Lockdown",
    "Cloud Firestore is explicitly disabled and locked down via security rules (allow read, write: if false;). Zero business documents or user records are stored in Firestore.",
  );
  w.bullet(
    "Atomic Sharded Object Storage",
    "Business records (documents, document_revisions, audit_logs, app_users, document_sequences, withholding_records) and digital signatures are stored in a 32-shard, SHA-256 checksum-verified storage layer (OPTIMA_R2_RECORDS_V1) with optimistic concurrency control (ETag/generation matching), automatic pre-commit manifest checkpoints, and bounded integrity limits (32 MiB / 100,000 records).",
  );
  w.callout(
    "IMPORTANT PRODUCTION DEPLOYMENT NOTE FOR IT (PERSISTENCE)",
    "When OPTIMA_GCS_BUCKET is unset (preview/sandbox mode), storage defaults to local container disk (.optima-local with 0700/0600 permissions), which is ephemeral on Cloud Run container restarts. For production company roll-out, attach a private Google Cloud Storage (GCS) bucket with Uniform Bucket-Level Access, Public Access Prevention, and object versioning, and set OPTIMA_GCS_BUCKET. Cloud Run authenticates natively via its Runtime Service Account without static JSON keys.",
  );

  // SECTION 2
  w.sectionHeading("2", "Security Architecture & Controls");
  w.subHeading("2.1 Authentication & Credential Governance");
  w.bullet(
    "Zero Password Storage in App",
    "The application never stores, hashes, inspects, or logs employee passwords. All credential storage and one-time password links are managed exclusively by Google Identity Platform / Firebase Auth.",
  );
  w.bullet(
    "Cryptographic ID Token Validation",
    "Every login verifies Google's RS256 JWT ID token directly against Google's official JWKS endpoint (securetoken@system.gserviceaccount.com), validating signature, issuer, audience, expiration (exp), issued-at (iat), and auth_time.",
  );
  w.bullet(
    "Strict Corporate Domain & Pre-Enrollment",
    "Access is restricted to @optima-training.com (configurable via OPTIMA_ALLOWED_EMAIL_DOMAIN). Public self-signup is disabled; possessing a company email alone grants zero access unless enrolled and marked Active by an Admin.",
  );
  w.bullet(
    "Password Policy & Anti-Enumeration",
    "Passwords require 10-128 characters including both alphabetic letters and numbers. Login and Forgot Password return identical generic messages regardless of whether an account exists or is disabled.",
  );

  w.subHeading("2.2 Session Security, CSRF & Brute-Force Protection");
  w.bullet(
    "Signed Opaque Server Sessions",
    "256-bit random session IDs stored server-side with an 8-hour TTL. The optima_session cookie is HMAC-SHA256 signed (constant-time timingSafeEqual check), HttpOnly, Secure over HTTPS, and Path=/.",
  );
  w.bullet(
    "Same-Origin & Instant Revocation",
    "Origin header validation (against Host, X-Forwarded-Host, and OPTIMA_PUBLIC_ORIGIN) is enforced on auth and all mutating API methods (POST/PUT/PATCH/DELETE). Disabling an account or resetting a password immediately revokes all active sessions across all devices.",
  );
  w.bullet(
    "Zero-Trust Server Enforcement",
    "Every protected workspace route, API, PDF download, signature image, export, backup, and Admin endpoint verifies active session, Active status, and role server-side (401 unauthenticated, 403 unauthorized/revoked) with Cache-Control: no-store.",
  );
  w.bullet(
    "Identity-Binding & Content Hardening",
    "Each email binds to one immutable authProviderUid; UID mismatches or ambiguous legacy IDs block login and log USER_IDENTITY_CONFLICT for Admin review. Rich text strips scripts, links, and external media; ZIP backups enforce 32 MiB / 48 MiB expanded / 1,000-record limits with SHA-256 verification.",
  );

  w.table(
    ["Protected Endpoint", "Per-IP Limit", "Per-Account + IP Limit", "Window"],
    [
      ["Sign-In (/api/auth/login)", "20 attempts", "5 attempts", "15 minutes"],
      ["Forgot Password (/api/auth/forgot-password)", "10 requests", "3 requests", "15 minutes"],
      ["Reset Confirmation (/api/auth/reset-password)", "15 attempts", "N/A", "15 minutes"],
    ],
    [0.44, 0.18, 0.22, 0.16],
  );

  // SECTION 3
  w.sectionHeading("3", "Thailand PDPA (B.E. 2562) Compliance Posture");
  w.subHeading("3.1 Categories of Personal Data Processed");
  w.bullet(
    "Employee Records",
    "Corporate email, display name, job position, business phone number, uploaded digital signature image, auth provider UID, and timestamped activity audit logs.",
  );
  w.bullet(
    "Client & Vendor Records",
    "Company names, billing addresses, contact names/emails/phones, and 13-digit Thai Tax IDs / National IDs required for commercial invoicing and 50 Tawi withholding tax certificates.",
  );

  w.subHeading("3.2 Built-In Technical Safeguards (PDPA Section 37 Alignment)");
  w.bullet(
    "Access Control & Encryption",
    "Least-privilege RBAC (ADMIN vs USER), HTTPS/TLS encryption in transit, AES-256 encryption at rest on Google Cloud Storage / Identity Platform, and Cache-Control: no-store on all sensitive API responses.",
  );
  w.bullet(
    "Full Auditability & Controlled Portability",
    "Immutable audit_logs record sign-ins, document creation/edits/views, user additions, role/status diffs, password resets, and settings changes with actor ID, email, and UTC timestamps. Signed ZIP exports support controlled audits and data-subject requests.",
  );

  w.subHeading("3.3 Organizational Governance Recommendations for IT & Legal");
  w.bullet(
    "Corporate GCP & Data Residency",
    "Host Cloud Run, GCS, and Identity Platform inside OPTIMA's corporate GCP organization under Google Cloud's Data Processing Addendum (DPA), selecting an approved region (e.g., asia-southeast1 Singapore) aligned with PDPA Sections 28-29.",
  );
  w.bullet(
    "Retention & Privacy Notice",
    "Align financial/50 Tawi retention with Thai Revenue Code / Accounting Act (typically 5-10 years), publish an employee/vendor Privacy Notice citing Contract Performance and Legal Obligation (PDPA Section 24), and formalize internal DSAR handling via Admin Backup/Directory tools.",
  );

  // SECTION 4 — start cleanly on Page 3 so the RBAC matrix never splits
  w.newPage(false);
  w.sectionHeading("4", "Admin & User Access Management");
  w.subHeading("4.1 Role-Based Access Control (RBAC) Matrix");
  w.table(
    ["System Capability", "USER", "ADMIN"],
    [
      ["Create, edit, issue, cancel & print Quotations / Invoices / Receipts", "Allowed", "Allowed"],
      ["Manage personal Issuer Profile & personal document defaults", "Allowed", "Allowed"],
      ["Access Business Directory & attach own signature to documents", "Allowed", "Allowed"],
      ["User Management (list, add, send setup link, change role, disable)", "Denied (403)", "Allowed"],
      ["Company & Default Signatory Settings (legal details, default signature)", "Read-only", "Allowed"],
      ["Withholding Tax (50 Tawi) Module", "Denied (403)", "Allowed"],
      ["System Backup, Restore, Recovery Mode & Storage Integrity Check", "Denied (403)", "Allowed"],
      ["Full System Activity / Audit Logs & IT Brief PDF Download", "Denied (403)", "Allowed"],
    ],
    [0.68, 0.16, 0.16],
  );

  w.subHeading("4.2 Onboarding, Offboarding & Anti-Lockout Safeguards");
  w.bullet(
    "Server-Controlled Initial Admin",
    "Defined solely via OPTIMA_BOOTSTRAP_EMAIL (default: thanajirath@optima-training.com). No public admin-claim screen exists, and the first user to sign in never automatically receives Admin rights.",
  );
  w.bullet(
    "Anti-Lockout Protections",
    "Bootstrap admin is protected from UI modification; Admins cannot disable or demote themselves; the server strictly blocks disabling or demoting the last active ADMIN.",
  );
  w.bullet(
    "Zero-Knowledge Employee Onboarding",
    "Admin adds the @optima-training.com email and role in Settings -> Users and access, then clicks Send setup link (POST /api/users/invite). The employee sets their own password via a one-time link at /reset-password. Admins never set or see employee passwords.",
  );
  w.bullet(
    "Immediate Offboarding",
    "Setting an employee to Inactive (behind a confirmation dialog) atomically records the before/after audit log and revokes all active sessions immediately.",
  );

  // SECTION 5
  w.sectionHeading("5", "Production Environment Variables Checklist (IT Handover)");
  w.paragraph(
    "Configure the following server-side variables via Google Cloud Secret Manager / Cloud Run environment settings when deploying or migrating into OPTIMA's corporate Google Cloud project:",
  );
  w.table(
    ["Environment Variable", "Required", "Purpose & Configuration Notes"],
    [
      ["OPTIMA_GCS_BUCKET", "Yes (Prod)", "Private GCS bucket for durable records, checkpoints, sessions & signatures"],
      ["OPTIMA_AUTH_PROJECT_ID", "Yes", "Corporate GCP / Firebase Project ID with Email/Password Auth enabled"],
      ["OPTIMA_AUTH_API_KEY", "Yes", "Identity Platform / Firebase Web API Key (server-side only)"],
      ["OPTIMA_AUTH_SESSION_SECRET", "Yes (Prod)", "High-entropy random secret (32+ chars) for HMAC session signing"],
      ["OPTIMA_BOOTSTRAP_EMAIL", "Yes", "Protected initial corporate admin (thanajirath@optima-training.com)"],
      ["OPTIMA_PUBLIC_ORIGIN", "Recommended", "Production URL (e.g. https://studio.optima-training.com) for origin & reset URLs"],
      ["OPTIMA_ALLOWED_EMAIL_DOMAIN", "Optional", "Allowed corporate email domain (defaults to optima-training.com)"],
      ["OPTIMA_AUTH_SERVICE_ACCOUNT_JSON", "Optional", "Only outside GCP. On Cloud Run, grant Runtime Service Account Firebase Auth Admin & Storage Object User roles"],
    ],
    [0.35, 0.17, 0.48],
    [0],
  );

  w.finalizeFooters();
  return pdf.save();
}
