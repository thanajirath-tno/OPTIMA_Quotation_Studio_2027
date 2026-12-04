import { storageHandler } from "../../../../../db";
import { desc, eq } from "../../../../../db/query";
import { getAllowedUser } from "../../../../../lib/authorization";
import { getDb } from "../../../../../db";
import { documentRevisions } from "../../../../../db/schema";
export const dynamic = "force-dynamic";
async function handleGET(_request: Request, context: { params: Promise<{ id: string }> }) {
  if (!await getAllowedUser()) return Response.json({ error: "Access denied" }, { status: 403 });
  const { id } = await context.params;
  const revisions = await getDb().select().from(documentRevisions).where(eq(documentRevisions.documentId, id)).orderBy(desc(documentRevisions.revision));
  return Response.json({ revisions: revisions.map(r => ({ ...r, payload: JSON.parse(r.payload) })) });
}

export const GET = storageHandler(handleGET);
