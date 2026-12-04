import { storageHandler } from "../../../db";
import { getAllowedUser } from "../../../lib/authorization";
import { asc } from "../../../db/query";
import { getDb } from "../../../db";
import { auditLogs, documents } from "../../../db/schema";
import { isAdmin } from "../../../lib/authorization";

export const dynamic = "force-dynamic";

function csvCell(value: unknown) {
  return `"${( /^[=+@\-\t\r]/.test(String(value ?? "")) ? "\'" + String(value ?? "") : String(value ?? "") ).replaceAll('"', '""')}"`;
}

async function handleGET(request: Request) {
  const user = await getAllowedUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!await isAdmin(user)) return Response.json({ error: "เฉพาะ Admin เท่านั้นที่ส่งออกข้อมูลได้" }, { status: 403 });
  try {
    const db = getDb();
    const rows = await db.select().from(documents).orderBy(asc(documents.createdAt));
    const date = new Date().toISOString().slice(0, 10);
    if (new URL(request.url).searchParams.get("format") === "json") {
      const logs = await db.select().from(auditLogs).orderBy(asc(auditLogs.createdAt));
      const body = JSON.stringify({ format:"optima-document-export-v1",completeBackup:false,warning:"Document export only. Use Complete backup ZIP for restore, including revisions, signatures, access and settings.",exportedAt: new Date().toISOString(), documents: rows.map((row) => ({ ...row, payload: JSON.parse(row.payload) })), auditLogs: logs }, null, 2);
      return new Response(body, { headers: { "Content-Type": "application/json; charset=utf-8", "Content-Disposition": `attachment; filename="optima-document-export-${date}.json"`, "Cache-Control": "no-store" } });
    }
    const headers = ["Document No", "Type", "Status", "Client Company", "Issue Date", "Currency", "Total", "Updated By", "Updated At"];
    const lines = [headers.map(csvCell).join(","), ...rows.map((row) => [row.documentNo, row.documentType, row.status, row.clientCompany, row.issueDate, row.currency, (row.totalMinor / 100).toFixed(2), row.updatedByEmail, row.updatedAt].map(csvCell).join(","))];
    return new Response("\uFEFF" + lines.join("\r\n"), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="optima-documents-${date}.csv"`, "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("export api", error);
    return Response.json({ error: "ไม่สามารถส่งออกข้อมูลได้" }, { status: 500 });
  }
}

export const GET = storageHandler(handleGET);
