import { storageHandler } from "../../../db";
import { getAllowedUser } from "../../../lib/authorization";
import { validSignatureImage } from "../../../lib/signature-image";
import { env } from "../../../port/runtime";
import { readJsonObject, requestInputResponse } from "../../../lib/request-input";

export const dynamic = "force-dynamic";

async function handlePOST(request: Request) {
  const user = await getAllowedUser();
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { dataUrl } = await readJsonObject(request,2_200_000);
    const match = typeof dataUrl === "string" ? dataUrl.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/) : null;
    if (!match) return Response.json({ error: "รองรับเฉพาะ PNG, JPG และ WebP" }, { status: 400 });
    const bytes = Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0));
    if (bytes.byteLength > 1_572_864) return Response.json({ error: "ไฟล์ลายเซ็นต้องไม่เกิน 1.5 MB" }, { status: 413 });
    if (!validSignatureImage(bytes, `image/${match[1]}`)) return Response.json({ error: "Invalid image file" }, { status: 400 });
    const key = crypto.randomUUID();
    const contentType = `image/${match[1]}`;
    await env.BUCKET.put(`signatures/${key}`, bytes, { httpMetadata: { contentType }, customMetadata: { uploadedBy: user.userId } });
    return Response.json({ key });
  } catch (error) {
    const inputError = requestInputResponse(error);
    if (inputError) return inputError;
    if (error instanceof DOMException && error.name === "InvalidCharacterError") return Response.json({error:"Invalid image encoding"},{status:400});
    console.error("signature upload", error);
    return Response.json({ error: "ไม่สามารถบันทึกลายเซ็นได้" }, { status: 500 });
  }
}

export const POST = storageHandler(handlePOST);
