import { storageHandler } from "../../../db";
import { asc, eq } from "../../../db/query";
import { getAllowedUser, isAdmin, BOOTSTRAP_ADMIN, normalizedEmail } from "../../../lib/authorization";
import { getDb } from "../../../db";
import { appUsers, auditLogs } from "../../../db/schema";
import { readJsonObject, requestInputResponse } from "../../../lib/request-input";
export const dynamic = "force-dynamic";
async function handleGET() {
  const user = await getAllowedUser();
  if (!user || !await isAdmin(user)) return Response.json({ error: "Admin access required" }, { status: 403 });
  const users = await getDb().select().from(appUsers).orderBy(asc(appUsers.email));
  return Response.json({ users: [{ email: BOOTSTRAP_ADMIN, role: "ADMIN", active: true, protected: true }, ...users.filter(x => x.email !== BOOTSTRAP_ADMIN)] });
}
async function handlePOST(request: Request) {
  const user = await getAllowedUser();
  if (!user || !await isAdmin(user)) return Response.json({ error: "Admin access required" }, { status: 403 });
  let input: Record<string,unknown>;
  try { input = await readJsonObject(request,64*1024); }
  catch (error) { return requestInputResponse(error) ?? Response.json({error:"Unable to read user details"},{status:500}); }
  if (typeof input.email !== "string" || typeof input.role !== "string") return Response.json({error:"Invalid user details"},{status:400});
  const email = normalizedEmail(input.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !["ADMIN", "USER"].includes(String(input.role)) || typeof input.active !== "boolean") return Response.json({ error: "Invalid user details" }, { status: 400 });
  if (email === BOOTSTRAP_ADMIN || email === normalizedEmail(user.email) && (!input.active || input.role !== "ADMIN")) return Response.json({ error: "Cannot remove your own administrator access" }, { status: 400 });
  const now = new Date().toISOString();
  await getDb().batch([
    getDb().insert(appUsers).values({ email, role: String(input.role), active: input.active, updatedAt: now }).onConflictDoUpdate({ target: appUsers.email, set: { role: String(input.role), active: input.active, updatedAt: now } }),
    getDb().insert(auditLogs).values({ id: crypto.randomUUID(), action: "USER_ACCESS_UPDATED", actorId: user.userId, actorEmail: user.email, details: `${email}: ${input.role}, active=${input.active}`, createdAt: now }),
  ]);
  return Response.json({ email });
}

export const GET = storageHandler(handleGET);
export const POST = storageHandler(handlePOST);
