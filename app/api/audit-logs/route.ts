import { storageHandler } from "../../../db";
import { getAllowedUser } from "../../../lib/authorization";
import {activityPredicate} from "../../../lib/activity-filter";
import { desc } from "../../../db/query";
import { getDb } from "../../../db";
import { auditLogs } from "../../../db/schema";
import { isAdmin } from "../../../lib/authorization";

export const dynamic = "force-dynamic";

async function handleGET(request: Request) {
  const user = await getAllowedUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!await isAdmin(user)) return Response.json({ error: "เฉพาะ Admin เท่านั้นที่ดู Audit Log ได้" }, { status: 403 });
  let predicate;try{predicate=activityPredicate(new URL(request.url).searchParams);}catch(error){return Response.json({error:error instanceof Error?error.message:"Invalid filters"},{status:400});}
  try {
    const rows = await getDb().select().from(auditLogs).where(predicate).orderBy(desc(auditLogs.createdAt)).limit(100).offset(Math.max(0, Number(new URL(request.url).searchParams.get("offset")) || 0));
    return Response.json({ logs: rows });
  } catch (error) {
    console.error("audit api", error);
    return Response.json({ error: "ไม่สามารถโหลดประวัติการใช้งานได้" }, { status: 500 });
  }
}

export const GET = storageHandler(handleGET);
