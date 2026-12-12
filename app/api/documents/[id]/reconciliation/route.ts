import { storageHandler } from "../../../../../db";
import { requireApiUser } from "../../../../../lib/authorization";
import { getDb } from "../../../../../db";
import { documents } from "../../../../../db/schema";
import { and, eq, ne, payloadValue } from "../../../../../db/query";
import { paymentSummary } from "../../../../../lib/reconciliation";
import { isPropagatedFirestoreError } from "../../../../../lib/firestore-records";
export const dynamic = "force-dynamic";
async function handleGET(request: Request, context: {params: Promise<{id:string}>}) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  try {
    const {id} = await context.params;
    const db = getDb();
    const [invoice] = await db.select().from(documents).where(eq(documents.id,id)).limit(1);
    if (!invoice || invoice.documentType !== "INVOICE") return Response.json({error:"Invoice not found"},{status:404});
    if (invoice.status === "CANCELLED") return Response.json({error:"Invoice is cancelled; there is no active payment balance."},{status:409});
    const receipts = await db.select().from(documents).where(and(eq(documents.documentType,"RECEIPT"),ne(documents.status,"CANCELLED"),eq(payloadValue(documents.payload, 'relatedInvoiceNo'), invoice.documentNo)));
    return Response.json({documentId:id,revision:invoice.revision,payment:paymentSummary(invoice,receipts)},{headers:{"Cache-Control":"no-store"}});
  } catch (error) {
    if (isPropagatedFirestoreError(error)) throw error;
    return Response.json({error:"Unable to load payment reconciliation. No documents have been changed."},{status:500});
  }
}

export const GET = storageHandler(handleGET);
