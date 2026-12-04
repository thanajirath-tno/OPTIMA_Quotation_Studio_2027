import {recordViewInBackground} from '../../../../lib/view-audit';
import { storageHandler } from "../../../../db";
import { getAllowedUser } from "../../../../lib/authorization";
import { and, eq, ne, payloadValue, increment } from "../../../../db/query";
import { getDb } from "../../../../db";
import { auditLogs, documents, documentRevisions } from "../../../../db/schema";
import { isAdmin } from "../../../../lib/authorization";
import { paymentGuardError } from "../../../../lib/payment-guard-errors";
import { documentDisplayPayload } from "../../../../lib/document-validation";

export const dynamic = "force-dynamic";

async function handleGET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getAllowedUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await context.params;
    const db = getDb();
    const [row] = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
    if (!row) return Response.json({ error: "ไม่พบเอกสาร" }, { status: 404 });
    const payload = JSON.parse(row.payload) as Record<string, unknown>;
    let displayStatus = row.status;
    if (row.status === "CANCELLED") {
      const [previous] = await db.select({status: documentRevisions.status}).from(documentRevisions).where(and(eq(documentRevisions.documentId,row.id),eq(documentRevisions.revision,row.revision - 1))).limit(1);
      displayStatus = previous?.status ?? String(payload.documentStatus ?? (row.documentType === "RECEIPT" ? "PAID" : "DRAFT"));
    }
    recordViewInBackground({ id: crypto.randomUUID(), documentId: row.id, documentNo: row.documentNo, action: "VIEWED", actorId: user.userId, actorEmail: user.email, details: "เปิดดูเอกสาร", createdAt: new Date().toISOString() });
    return Response.json({ document: { ...row, payload: { ...documentDisplayPayload(payload), id: row.id, documentNo: row.documentNo, documentType: row.documentType, clientCompany: row.clientCompany, issueDate: row.issueDate, currency: row.currency, revision: row.revision, documentStatus: displayStatus }, cancelled: row.status === "CANCELLED" } }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("document detail api", error);
    return Response.json({ error: "ไม่สามารถเปิดเอกสารได้" }, { status: 500 });
  }
}

async function handleDELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getAllowedUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!await isAdmin(user)) return Response.json({ error: "เฉพาะ Admin เท่านั้นที่ยกเลิกเอกสารได้" }, { status: 403 });
  try {
    const { id } = await context.params;
    const db = getDb();
    const [row] = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
    if (!row) return Response.json({ error: "ไม่พบเอกสาร" }, { status: 404 });
    if (row.status === "CANCELLED") return Response.json({error:"Document already cancelled"},{status:409});
    if (row.documentType === "INVOICE") {
      const activeReceipts = await db.select({documentNo:documents.documentNo}).from(documents).where(and(eq(documents.documentType,"RECEIPT"),ne(documents.status,"CANCELLED"),eq(payloadValue(documents.payload, 'relatedInvoiceNo'), row.documentNo)));
      if (activeReceipts.length) return Response.json({error:paymentGuardError("OPTIMA_ACTIVE_RECEIPTS"),receipts:activeReceipts.map(receipt=>receipt.documentNo)},{status:409});
    }
    const now = new Date().toISOString();
    await db.batch([
      db.insert(documentRevisions).values({ id: crypto.randomUUID(), documentId: row.id, revision: row.revision, documentNo: row.documentNo, payload: row.payload, status: row.status, actorEmail: user.email, createdAt: now }),
      db.update(documents).set({ revision: increment(documents.revision), status: "CANCELLED", updatedById: user.userId, updatedByEmail: user.email, updatedAt: now }).where(eq(documents.id, id)),
      db.insert(auditLogs).values({ id: crypto.randomUUID(), documentId: row.id, documentNo: row.documentNo, action: "CANCELLED", actorId: user.userId, actorEmail: user.email, details: "ยกเลิกและเก็บเอกสารไว้ในระบบ", createdAt: now }),
    ]);
    return Response.json({ id, documentNo: row.documentNo, cancelledAt: now });
  } catch (error) {
    const paymentError = paymentGuardError(error);
    if (paymentError) return Response.json({error:paymentError},{status:409});
    if (String(error).includes("document_revisions")) return Response.json({error:"Document changed. Reload before cancelling."},{status:409});
    console.error("document cancel api", error);
    return Response.json({ error: "ไม่สามารถยกเลิกเอกสารได้" }, { status: 500 });
  }
}

async function handlePATCH(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getAllowedUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!await isAdmin(user)) return Response.json({ error: "เฉพาะ Admin เท่านั้นที่กู้คืนเอกสารได้" }, { status: 403 });
  try {
    const { id } = await context.params;
    const db = getDb();
    const [row] = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
    if (!row) return Response.json({ error: "ไม่พบเอกสาร" }, { status: 404 });
    if (row.status !== "CANCELLED") return Response.json({error:"Only cancelled documents can be restored"},{status:400});
    const payload = JSON.parse(row.payload) as { documentStatus?: unknown };
    const [previous] = await db.select({status: documentRevisions.status}).from(documentRevisions).where(and(eq(documentRevisions.documentId,row.id),eq(documentRevisions.revision,row.revision - 1))).limit(1);
    const desired = String(previous?.status ?? payload.documentStatus ?? (row.documentType === "RECEIPT" ? "PAID" : "DRAFT"));
    const restoredStatus = ["DRAFT", "SAVED", "ISSUED", "PAID"].includes(desired) ? desired : "DRAFT";
    const now = new Date().toISOString();
    await db.batch([
      db.insert(documentRevisions).values({ id: crypto.randomUUID(), documentId: row.id, revision: row.revision, documentNo: row.documentNo, payload: row.payload, status: row.status, actorEmail: user.email, createdAt: now }),
      db.update(documents).set({ revision: increment(documents.revision), status: restoredStatus, updatedById: user.userId, updatedByEmail: user.email, updatedAt: now }).where(eq(documents.id, id)),
      db.insert(auditLogs).values({ id: crypto.randomUUID(), documentId: row.id, documentNo: row.documentNo, action: "RESTORED", actorId: user.userId, actorEmail: user.email, details: `กู้คืนเอกสารเป็นสถานะ ${restoredStatus}`, createdAt: now }),
    ]);
    return Response.json({ id, documentNo: row.documentNo, status: restoredStatus, restoredAt: now });
  } catch (error) {
    const paymentError = paymentGuardError(error);
    if (paymentError) return Response.json({error:paymentError},{status:409});
    if (String(error).includes("document_revisions")) return Response.json({error:"Document changed. Reload before restoring."},{status:409});
    console.error("document restore api", error);
    return Response.json({ error: "ไม่สามารถกู้คืนเอกสารได้" }, { status: 500 });
  }
}

export const GET = storageHandler(handleGET);
export const DELETE = storageHandler(handleDELETE);
export const PATCH = storageHandler(handlePATCH);
