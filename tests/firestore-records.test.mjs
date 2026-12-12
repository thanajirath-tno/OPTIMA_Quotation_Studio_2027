import test from "node:test";
import assert from "node:assert/strict";
import { verifyRulesContract } from "../firestore.rules.test";
import {
  bindFirestoreToken,
  extractRequestBearerToken,
  getActiveFirestoreToken,
  runWithFirestoreToken,
} from "../lib/firestore-context";
import {
  FIRESTORE_CHUNK_CHARS,
  SYSTEM_PROFILE_DOC_ID,
  buildProfileWrites,
  buildWithholdingWrites,
  decodeAuditRow,
  decodeDocumentRow,
  decodeRevisionRow,
  decodeSequenceRow,
  decodeStudioMeta,
  encodeAuditRow,
  encodeDocumentRow,
  encodeFirestoreFields,
  encodeRevisionRow,
  encodeSequenceDocId,
  encodeSequenceRow,
  encodeStudioMeta,
  splitPayloadChunks,
} from "../lib/firestore-records";

function asRawDoc(record, updateTime = "2026-12-10T00:00:00Z") {
  return {
    fields: encodeFirestoreFields(record),
    updateTime,
  };
}

test("Firestore security rules contract covers all permanent studio collections and invariants", () => {
  verifyRulesContract();
});

test("Firestore entity codecs round-trip documents, revisions, audit logs, sequences, and metadata", () => {
  const docRow = {
    id: "doc-001",
    documentNo: "QT-2612-001",
    documentType: "QUOTATION",
    clientCompany: "Optima Client Co., Ltd.",
    issueDate: "2026-12-10",
    currency: "THB",
    totalMinor: 1250000,
    status: "ISSUED",
    revision: 2,
    payload: JSON.stringify({ note: "Round-trip test" }),
    createdById: "uid-1",
    createdByEmail: "owner@optima-training.com",
    updatedById: "uid-1",
    updatedByEmail: "owner@optima-training.com",
    createdAt: "2026-12-10T01:00:00.000Z",
    updatedAt: "2026-12-10T02:00:00.000Z",
  };
  assert.deepEqual(decodeDocumentRow(asRawDoc(encodeDocumentRow(docRow))), docRow);

  const revRow = {
    id: "rev-001",
    documentId: "doc-001",
    revision: 2,
    payload: docRow.payload,
    documentNo: "QT-2612-001",
    status: "ISSUED",
    createdAt: "2026-12-10T02:00:00.000Z",
    actorEmail: "owner@optima-training.com",
  };
  assert.deepEqual(decodeRevisionRow(asRawDoc(encodeRevisionRow(revRow))), revRow);

  const auditRow = {
    id: "audit-001",
    documentId: null,
    documentNo: null,
    action: "USER_SIGNED_IN",
    actorId: "uid-1",
    actorEmail: "owner@optima-training.com",
    details: "Signed in",
    createdAt: "2026-12-10T02:05:00.000Z",
  };
  assert.deepEqual(decodeAuditRow(asRawDoc(encodeAuditRow(auditRow))), auditRow);

  const seqRow = {
    key: "QUOTATION:2612",
    lastNumber: 14,
    updatedAt: "2026-12-10T02:06:00.000Z",
  };
  assert.deepEqual(decodeSequenceRow(asRawDoc(encodeSequenceRow(seqRow))), seqRow);
  const seqDocId = encodeSequenceDocId(seqRow.key);
  assert.match(seqDocId, /^seq_[0-9a-f]{32}$/);
  assert.equal(seqDocId, encodeSequenceDocId(seqRow.key));

  const meta = {
    format: "OPTIMA_FIRESTORE_V1",
    revision: 7,
    commitId: "commit-abc",
    committedAt: 1765332000000,
    verified: true,
    recovery: {
      id: "rec-1",
      owner: "uid-1",
      email: "admin@optima-training.com",
      startedAt: "2026-12-10T02:00:00.000Z",
    },
    updateTime: "2026-12-10T02:06:00Z",
  };
  assert.deepEqual(decodeStudioMeta(asRawDoc(encodeStudioMeta(meta), meta.updateTime)), meta);
});

test("Oversized 50 Tawi and profile payloads chunk transparently and delete obsolete parts on shrink", () => {
  const prevTrust = process.env.OPTIMA_TRUST_OAI_HEADERS;
  const prevRuntime = process.env.OPTIMA_RUNTIME;
  const prevBucket = process.env.OPTIMA_GCS_BUCKET;
  delete process.env.OPTIMA_TRUST_OAI_HEADERS;
  delete process.env.OPTIMA_RUNTIME;
  delete process.env.OPTIMA_GCS_BUCKET;

  try {
    const bigPayload = "X".repeat(FIRESTORE_CHUNK_CHARS * 2 + 123);
    const chunks = splitPayloadChunks(bigPayload, FIRESTORE_CHUNK_CHARS);
    assert.equal(chunks.length, 3);
    assert.equal(chunks.join(""), bigPayload);

    const whtBigWrites = buildWithholdingWrites(
      {
        id: "wht-001",
        revision: 1,
        payload: bigPayload,
        createdBy: "owner@optima-training.com",
        createdAt: "2026-12-10T01:00:00.000Z",
        updatedAt: "2026-12-10T01:00:00.000Z",
      },
      0,
    );
    // 1 parent doc + 3 chunk docs
    assert.equal(whtBigWrites.length, 4);
    assert.equal(whtBigWrites[0].update?.fields.partCount.integerValue, "3");
    assert.equal(whtBigWrites[0].update?.fields.payload.stringValue, "");
    assert.match(whtBigWrites[1].update?.name ?? "", /studio_withholding\/wht-001\/parts\/0$/);
    assert.match(whtBigWrites[3].update?.name ?? "", /studio_withholding\/wht-001\/parts\/2$/);

    // Shrinking back to inline deletes all 3 previous parts
    const whtSmallWrites = buildWithholdingWrites(
      {
        id: "wht-001",
        revision: 2,
        payload: JSON.stringify({ compact: true }),
        createdBy: "owner@optima-training.com",
        createdAt: "2026-12-10T01:00:00.000Z",
        updatedAt: "2026-12-10T02:00:00.000Z",
      },
      3,
    );
    assert.equal(whtSmallWrites.length, 4);
    assert.equal(whtSmallWrites[0].update?.fields.partCount.integerValue, "0");
    assert.match(whtSmallWrites[1].delete ?? "", /studio_withholding\/wht-001\/parts\/0$/);
    assert.match(whtSmallWrites[3].delete ?? "", /studio_withholding\/wht-001\/parts\/2$/);

    // System profile maps to system_shared and shrinks cleanly from 2 parts to 1 inline doc
    const systemEmail = "bootstrap-admin@example.invalid";
    const profileWrites = buildProfileWrites(
      {
        email: systemEmail,
        role: "ADMIN",
        active: true,
        updatedAt: "2026-12-10T02:00:00.000Z",
        companySettings: { nameEn: "OPTIMA" },
      },
      systemEmail,
      2,
    );
    assert.equal(profileWrites.length, 3);
    assert.match(
      profileWrites[0].update?.name ?? "",
      new RegExp(`studio_profiles/${SYSTEM_PROFILE_DOC_ID}$`),
    );
    assert.equal(profileWrites[0].update?.fields.scope.stringValue, "SYSTEM");
    assert.match(
      profileWrites[1].delete ?? "",
      new RegExp(`studio_profiles/${SYSTEM_PROFILE_DOC_ID}/parts/0$`),
    );
    assert.match(
      profileWrites[2].delete ?? "",
      new RegExp(`studio_profiles/${SYSTEM_PROFILE_DOC_ID}/parts/1$`),
    );
  } finally {
    if (prevTrust !== undefined) process.env.OPTIMA_TRUST_OAI_HEADERS = prevTrust;
    if (prevRuntime !== undefined) process.env.OPTIMA_RUNTIME = prevRuntime;
    if (prevBucket !== undefined) process.env.OPTIMA_GCS_BUCKET = prevBucket;
  }
});

test("Firestore AsyncLocalStorage isolates concurrent request tokens and parses bearer headers", async () => {
  assert.equal(getActiveFirestoreToken(), undefined);

  const [a, b] = await Promise.all([
    runWithFirestoreToken("aaa.bbb.ccc", async () => {
      await new Promise((r) => setTimeout(r, 15));
      return getActiveFirestoreToken();
    }),
    runWithFirestoreToken(undefined, async () => {
      bindFirestoreToken("ddd.eee.fff");
      await new Promise((r) => setTimeout(r, 5));
      return getActiveFirestoreToken();
    }),
  ]);

  assert.equal(a, "aaa.bbb.ccc");
  assert.equal(b, "ddd.eee.fff");
  assert.equal(getActiveFirestoreToken(), undefined);

  const reqWithX = new Request("https://example.test/api/documents", {
    headers: { "x-firebase-id-token": "hdr.pay.sig" },
  });
  assert.equal(extractRequestBearerToken(reqWithX), "hdr.pay.sig");

  const reqWithBearer = new Request("https://example.test/api/documents", {
    headers: { authorization: "Bearer aaa.bbb.ccc" },
  });
  assert.equal(extractRequestBearerToken(reqWithBearer), "aaa.bbb.ccc");

  const reqInvalid = new Request("https://example.test/api/documents", {
    headers: { authorization: "Bearer not-a-jwt" },
  });
  assert.equal(extractRequestBearerToken(reqInvalid), undefined);
});
