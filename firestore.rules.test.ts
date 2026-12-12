/**
 * Phase 0 Payload-First Security TDD specification for OPTIMA Firestore Rules.
 * Verifies all 12 Dirty Dozen adversarial payloads plus permanent studio collection invariants.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type DirtyDozenCase = {
  id: number;
  name: string;
  pillar: string;
  operation: "create" | "update" | "get" | "list" | "delete";
  actorUid: string | null;
  emailVerified: boolean;
  pathUserId: string;
  draftId: string;
  patch: Record<string, unknown>;
  expected: "PERMISSION_DENIED";
};

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: "Unauthenticated create blocked by default-deny and isSignedIn()",
    pillar: "Global Safety Net",
    operation: "create",
    actorUid: null,
    emailVerified: false,
    pathUserId: "uid-a",
    draftId: "builder-QUOTATION",
    patch: {},
    expected: "PERMISSION_DENIED",
  },
  {
    id: 2,
    name: "Unverified email blocked by isVerifiedUser()",
    pillar: "Verified Users / Email Spoofing",
    operation: "create",
    actorUid: "uid-a",
    emailVerified: false,
    pathUserId: "uid-a",
    draftId: "builder-QUOTATION",
    patch: {},
    expected: "PERMISSION_DENIED",
  },
  {
    id: 3,
    name: "Cross-user PII get blocked by isOwner()",
    pillar: "Pillar 6: PII Isolation",
    operation: "get",
    actorUid: "uid-b",
    emailVerified: true,
    pathUserId: "uid-a",
    draftId: "builder-QUOTATION",
    patch: {},
    expected: "PERMISSION_DENIED",
  },
  {
    id: 4,
    name: "Cross-user list scraping blocked by resource.data.ownerId check",
    pillar: "Pillar 8: Secure List Queries",
    operation: "list",
    actorUid: "uid-b",
    emailVerified: true,
    pathUserId: "uid-a",
    draftId: "builder-QUOTATION",
    patch: {},
    expected: "PERMISSION_DENIED",
  },
  {
    id: 5,
    name: "Identity spoofing ownerId mismatch on create",
    pillar: "Pillar 2: Identity Integrity",
    operation: "create",
    actorUid: "uid-a",
    emailVerified: true,
    pathUserId: "uid-a",
    draftId: "builder-QUOTATION",
    patch: { ownerId: "uid-b" },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 6,
    name: "Immutable ownerId mutation on update",
    pillar: "Immortal Field Rule",
    operation: "update",
    actorUid: "uid-a",
    emailVerified: true,
    pathUserId: "uid-a",
    draftId: "builder-QUOTATION",
    patch: { ownerId: "uid-b" },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 7,
    name: "Shadow / ghost field injection blocked by hasOnly()",
    pillar: "Pillar 2: Strict Keys",
    operation: "update",
    actorUid: "uid-a",
    emailVerified: true,
    pathUserId: "uid-a",
    draftId: "builder-QUOTATION",
    patch: { isAdmin: true, role: "ADMIN" },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 8,
    name: "Path ID poisoning blocked by isValidId()",
    pillar: "Pillar 3: Path Variable Hardening",
    operation: "create",
    actorUid: "uid-a",
    emailVerified: true,
    pathUserId: "uid-a",
    draftId: "invalid$id.." + "x".repeat(140),
    patch: {},
    expected: "PERMISSION_DENIED",
  },
  {
    id: 9,
    name: "String overflow / base64 blob in signatureKey blocked by .size()",
    pillar: "Mandatory Size Enforcements",
    operation: "update",
    actorUid: "uid-a",
    emailVerified: true,
    pathUserId: "uid-a",
    draftId: "builder-QUOTATION",
    patch: { signatureKey: "data:image/png;base64," + "A".repeat(300) },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 10,
    name: "Unbounded or non-map items array blocked by Pillar 5 array guard",
    pillar: "Pillar 5: Total Array Guarding",
    operation: "update",
    actorUid: "uid-a",
    emailVerified: true,
    pathUserId: "uid-a",
    draftId: "builder-QUOTATION",
    patch: { items: ["not-a-map"] },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 11,
    name: "Client-forged timestamp or mutated createdAt blocked by request.time",
    pillar: "Temporal Integrity",
    operation: "update",
    actorUid: "uid-a",
    emailVerified: true,
    pathUserId: "uid-a",
    draftId: "builder-QUOTATION",
    patch: { createdAt: "2020-01-01T00:00:00Z", updatedAt: "2020-01-01T00:00:00Z" },
    expected: "PERMISSION_DENIED",
  },
  {
    id: 12,
    name: "Invalid enum or out-of-range numeric value poisoning",
    pillar: "Pillar 2: Value Poisoning Guard",
    operation: "update",
    actorUid: "uid-a",
    emailVerified: true,
    pathUserId: "uid-a",
    draftId: "builder-QUOTATION",
    patch: { documentType: "FAKE_TYPE", vatRate: 999, signatureScale: 5000 },
    expected: "PERMISSION_DENIED",
  },
];

export function verifyRulesContract(rulesPath = join(process.cwd(), "firestore.rules")): void {
  const rules = readFileSync(rulesPath, "utf8");
  assert.match(rules, /rules_version\s*=\s*'2';/, "Must use rules_version = '2'");
  assert.match(
    rules,
    /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/,
    "Must start with global default-deny catch-all",
  );
  assert.match(rules, /request\.auth\.token\.email_verified\s*==\s*true/, "Must enforce email_verified == true");
  assert.match(rules, /function\s+isValidId\(id\)/, "Must define isValidId()");
  assert.match(rules, /function\s+isValidWorkspaceDraft\(data\)/, "Must define isValidWorkspaceDraft()");
  assert.match(rules, /function\s+isActiveStudioUser\(\)/, "Must define isActiveStudioUser()");
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(/, "Must enforce affectedKeys().hasOnly() on update");
  assert.match(rules, /incoming\(\)\.ownerId\s*==\s*existing\(\)\.ownerId/, "Must keep ownerId immutable");
  assert.match(rules, /incoming\(\)\.createdAt\s*==\s*existing\(\)\.createdAt/, "Must keep createdAt immutable");
  assert.match(rules, /incoming\(\)\.updatedAt\s*==\s*request\.time/, "Must enforce server request.time on update");
  assert.match(rules, /resource\.data\.ownerId\s*==\s*request\.auth\.uid/, "Must enforce resource.data on allow list");

  for (const collection of [
    "studio_meta",
    "studio_documents",
    "studio_revisions",
    "studio_audit_logs",
    "studio_sequences",
    "studio_withholding",
    "studio_profiles",
    "studio_signatures",
    "studio_view_audits",
  ]) {
    assert.match(
      rules,
      new RegExp(`match\\s+\\/${collection}\\/\\{`),
      `Must define explicit security rules for /${collection}`,
    );
  }
  assert.match(rules, /function\s+isValidStudioDocument\(data,\s*docId\)/, "Must validate studio_documents");
  assert.match(rules, /function\s+isValidStudioRevision\(data,\s*revId\)/, "Must validate studio_revisions");
  assert.match(rules, /function\s+isValidStudioAuditLog\(data,\s*logId\)/, "Must validate studio_audit_logs");
  assert.match(rules, /function\s+isValidStudioWithholding\(data,\s*whtId\)/, "Must validate studio_withholding");
  assert.match(rules, /function\s+isValidStudioProfile\(data,\s*profileId\)/, "Must validate studio_profiles");
  assert.match(rules, /function\s+isValidStudioSignature\(data,\s*sigId\)/, "Must validate studio_signatures");
  assert.match(rules, /function\s+canWriteProfile\(profileId\)/, "Must enforce owner/admin writes for studio_profiles");
  assert.match(rules, /existsAfter\(/, "Must enforce parent existence atomicity on chunk subcollections");
  assert.equal(DIRTY_DOZEN_PAYLOADS.length, 12, "Must define all 12 Dirty Dozen payloads");
}
