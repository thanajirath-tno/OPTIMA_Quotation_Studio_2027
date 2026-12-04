import { storageHandler } from "../../../../db";
import { getAllowedUser } from "../../../../lib/authorization";
import { env } from "../../../../port/runtime";

export const dynamic = "force-dynamic";

async function handleGET(_request: Request, context: { params: Promise<{ key: string }> }) {
  const user = await getAllowedUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const { key } = await context.params;
  if (!/^[0-9a-f-]{36}$/.test(key)) return new Response("Not found", { status: 404 });
  const object = await env.BUCKET.get(`signatures/${key}`);
  if (!object) return new Response("Not found", { status: 404 });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(object.body, { headers });
}

export const GET = storageHandler(handleGET);
