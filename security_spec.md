# OPTIMA Quotation Studio — Firestore Auto-Save Security Specification

## 1. Data Invariants & Relationship Map

- **Master Source of Truth:** Firebase Authentication (`request.auth.uid`) combined with email verification (`request.auth.token.email_verified == true`).
- **Collection Hierarchy:** `/users/{userId}/autosaves/{draftId}`
  - Every `WorkspaceDraft` document lives strictly under its owning employee's `{userId}` path.
  - Because `WorkspaceDraft` contains commercial and personal contact details (issuer phone/email, client address/tax ID/contact details), read and write access is strictly restricted to the verified owner (`request.auth.uid == userId && existing().ownerId == request.auth.uid`). No blanket `isSignedIn()` reads are allowed.
- **Path Hardening:** Both `{userId}` and `{draftId}` must match `^[a-zA-Z0-9_\-]+$` with length `<= 128`.
- **Schema Strictness:** Every create and update is gated by `isValidWorkspaceDraft(incoming())`, enforcing exact key allowlists (`hasAll` + `hasOnly`), exact primitive types, strict string `.size()` bounds, enum allowlists, bounded native `items` list (`size() <= 100`), immutable `ownerId` and `createdAt`, and server-enforced timestamps (`request.time`).
- **No Base64 Blobs / No JSON Strings:** Only `signatureKey` (UUID `<= 128` chars) is stored; all fields use native Firestore types.

## 2. The "Dirty Dozen" Adversarial Attack Payloads

Every payload below MUST return `PERMISSION_DENIED`:

1. **Unauthenticated Write:** `auth: null` attempting `create` on `/users/uid-a/autosaves/builder-QUOTATION`.
2. **Unverified Email Spoofing:** `auth: { uid: "uid-a", email: "user@optima-training.com", email_verified: false }` attempting `create` or `get`.
3. **Cross-User PII Read (`get`):** Verified `uid-b` attempting `get` on `/users/uid-a/autosaves/builder-QUOTATION`.
4. **Cross-User Query Scraping (`list`):** Verified `uid-b` attempting `list` on `/users/uid-a/autosaves`.
5. **Identity Spoofing on Create:** Verified `uid-a` writing `ownerId: "uid-b"` inside `/users/uid-a/autosaves/builder-QUOTATION`.
6. **Immutable `ownerId` Mutation on Update:** Verified `uid-a` attempting to change `ownerId` from `"uid-a"` to `"uid-b"` on update.
7. **Shadow / Ghost Field Injection:** Verified `uid-a` adding an undeclared key `isAdmin: true` or `role: "ADMIN"` on create or update.
8. **Path ID Poisoning:** Verified `uid-a` targeting a 200-character or special-character `draftId` (`"bad$id.."`).
9. **Resource Exhaustion / String Overflow:** Verified `uid-a` submitting `clientCompany` with 600 chars (`> 500`) or `signatureKey` containing a base64 image (`> 128` chars).
10. **Unbounded Array / Invalid Element Type:** Verified `uid-a` submitting `items` with 101 elements (`> 100`) or `items: ["not-a-map"]`.
11. **Timestamp Forgery:** Verified `uid-a` supplying a client-forged `createdAt` or `updatedAt` timestamp that does not equal `request.time`, or mutating `createdAt` during an update.
12. **Invalid Enum / Value Poisoning:** Verified `uid-a` setting `documentType: "FAKE_TYPE"`, `vatRate: 999`, or `signatureScale: 5000`.
