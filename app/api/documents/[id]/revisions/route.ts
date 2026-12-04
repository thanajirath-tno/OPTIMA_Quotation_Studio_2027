import { storageHandler } from "../../../../../db";
import { desc, eq } from "../../../../../db/query";
import { requireApiUser } from "../../../../../lib/authorization";
import { getDb } from "../../../../../db";
import { documentRevisions } from "../../../../../db/schema";
export const dynamic = "force-dynamic";
async function handleGET(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  const { id } = await context.params;
  const revisions = await getDb().select().from(documentRevisions).where(eq(documentRevisions.documentId, id)).orderBy(desc(documentRevisions.revision));
  return Response.json({ revisions: revisions.map(r => ({ ...r, payload: JSON.parse(r.payload) })) }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = storageHandler(handleGET);
