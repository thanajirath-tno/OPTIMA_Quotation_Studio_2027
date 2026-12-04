import { storageHandler } from "../../../db";
import { requireApiAdmin } from "../../../lib/authorization";
import { activityPredicate } from "../../../lib/activity-filter";
import { desc } from "../../../db/query";
import { getDb } from "../../../db";
import { auditLogs } from "../../../db/schema";

export const dynamic = "force-dynamic";

async function handleGET(request: Request) {
  const auth = await requireApiAdmin(request);
  if (!auth.ok) return auth.response;
  let predicate;
  try {
    predicate = activityPredicate(new URL(request.url).searchParams);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Invalid filters" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  try {
    const rows = await getDb()
      .select()
      .from(auditLogs)
      .where(predicate)
      .orderBy(desc(auditLogs.createdAt))
      .limit(100)
      .offset(Math.max(0, Number(new URL(request.url).searchParams.get("offset")) || 0));
    return Response.json({ logs: rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("audit api", error);
    return Response.json({ error: "ไม่สามารถโหลดประวัติการใช้งานได้" }, { status: 500 });
  }
}

export const GET = storageHandler(handleGET);
