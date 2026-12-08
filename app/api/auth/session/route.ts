import { NextResponse } from "next/server";
import { storageHandler } from "../../../../db";
import { isPasswordAuthConfigured } from "../../../../lib/auth-provider";
import { requireApiUser } from "../../../../lib/authorization";

export const dynamic = "force-dynamic";

async function handleGET(request: Request) {
  const auth = await requireApiUser(request);
  if (!auth.ok) return auth.response;
  return NextResponse.json(
    {
      authenticated: true,
      configured: isPasswordAuthConfigured(),
      user: {
        email: auth.user.email,
        role: auth.role,
        isSuperAdmin: auth.isSuperAdmin,
        displayName: auth.user.displayName,
      },
    },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

export const GET = storageHandler(handleGET);
