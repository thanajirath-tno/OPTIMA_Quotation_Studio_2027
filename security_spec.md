# OPTIMA Quotation Studio — Cloud Firestore Security Specification

## 1. Data Invariants & Relationship Map

- **Master Source of Truth:** Firebase Authentication (`request.auth.uid`, `request.auth.token.email`) combined with verified/password corporate sign-in (`isVerifiedUser()`) and the Super-Admin-managed corporate access list `/app_users/{emailId}`.
- **Active Studio Member Gate (`isActiveStudioUser()`):**
  - Grants studio data access strictly to the Super Admin (`thanajirath@optima-training.com`) OR an authenticated `@optima-training.com` user whose `/app_users/{email}` record exists with `active == true`.
  - Revoking or disabling a user in `/app_users/{email}` synchronously revokes access to all studio collections and subcollections (Pillar 1: Master Gate).
  - Single request-constant lookup per query (Pillar 8 Cost-Optimization Clause).
- **RBAC Isolation (`app_users` vs. `studio_profiles`):**
  - `/app_users/{emailId}` holds strictly RBAC fields (`role`, `active`, identity link metadata) and is writable ONLY by the Super Admin (`isBootstrapAdmin()`).
  - `/studio_profiles/{profileId}` stores non-RBAC `issuerProfile` & `documentDefaults` (per-user doc `{emailId}`, writable only by that owner or Super Admin) and shared `companySettings` & `businessDirectory` (`system_shared`, writable by active studio users).
- **Immutable Audit & Revision Trails:**
  - `/studio_revisions/{revId}` and `/studio_audit_logs/{logId}` are append-only (`allow update: if false; allow delete: if false;`).
- **Owner-Isolated Auto-Save Drafts:**
  - `/users/{userId}/autosaves/{draftId}` strictly isolates drafts to `isOwner(userId)` with server-enforced `request.time` timestamps and immutable `ownerId`/`createdAt`.
- **Bounded Chunks for Large Media & Evidence:**
  - `/studio_signatures/{sigId}/parts/{partId}`, `/studio_withholding/{whtId}/parts/{partId}`, and `/studio_profiles/{profileId}/parts/{partId}` enforce strict `<= 660,000` byte string caps and parent existence (`existsAfter(...)` Master Gate) so no single document can exceed Firestore's 1 MiB limit or accept orphaned writes.

## 2. Adversarial Attack Payloads ("Dirty Dozen" + Studio Record Guards)

Every payload below MUST return `PERMISSION_DENIED`:

1. **Unauthenticated Write:** `auth: null` attempting `create` on `/users/uid-a/autosaves/builder-QUOTATION` or `/studio_documents/doc-1`.
2. **Unverified / Non-Corporate Email Spoofing:** `auth: { uid: "uid-a", email: "outsider@gmail.com", email_verified: false }` attempting read or write on any collection.
3. **Cross-User PII Read (`get`):** Verified `uid-b` attempting `get` on `/users/uid-a/autosaves/builder-QUOTATION`.
4. **Cross-User Query Scraping (`list`):** Verified `uid-b` attempting `list` on `/users/uid-a/autosaves`.
5. **Identity Spoofing on Create:** Verified `uid-a` writing `ownerId: "uid-b"` inside `/users/uid-a/autosaves/builder-QUOTATION`.
6. **Immutable `ownerId` Mutation on Update:** Verified `uid-a` attempting to change `ownerId` from `"uid-a"` to `"uid-b"` on update.
7. **Shadow / Ghost Field Injection:** Verified user adding an undeclared key `isAdmin: true` or `role: "ADMIN"` on create or update across drafts, documents, or profiles.
8. **Path ID Poisoning:** Verified user targeting a 200-character or special-character document ID (`"bad$id.."`).
9. **Resource Exhaustion / String Overflow:** Verified user submitting `clientCompany` > 500 chars, `signatureKey` > 128 chars, or chunk `data` > 660,000 chars.
10. **Unbounded Array / Invalid Element Type:** Verified user submitting `items` with 101 elements (> 100) or non-map elements.
11. **Timestamp Forgery:** Verified user supplying a client-forged `createdAt` or `updatedAt` timestamp on drafts that does not equal `request.time`, or mutating `createdAt` during an update.
12. **Invalid Enum / Value Poisoning & Immutable History Tampering:** Verified user setting `documentType: "FAKE_TYPE"`, `vatRate: 999`, attempting to modify/delete `/studio_audit_logs/{id}` or `/studio_revisions/{id}`, or attempting to overwrite another employee's personal `/studio_profiles/{otherEmail}` or escalate their own role in `/app_users/{selfEmail}`.
