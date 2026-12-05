import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { env } from "../port/runtime";
import {
  getAuthProviderConfig,
  isAllowedCorporateEmail,
  normalizeEmailAddress,
} from "./auth-provider";

const USED_TOKEN_PREFIX = "optima-records/v1/setup-tokens/used-";
const DEFAULT_TTL_HOURS = 24;

interface SetupTokenPayload {
  v: 1;
  email: string;
  role: "ADMIN" | "USER";
  iat: number;
  exp: number;
  jti: string;
}

export type VerifiedSetupToken =
  | {
      ok: true;
      email: string;
      role: "ADMIN" | "USER";
      jti: string;
      tokenHash: string;
      expiresAt: string;
    }
  | { ok: false; code: "EXPIRED_OR_INVALID" };

function resolveTokenSigningSecret(): string {
  const configured = getAuthProviderConfig().sessionSecret;
  if (configured && configured.length >= 32) {
    return createHash("sha256")
      .update(`optima-password-setup-v1:${configured}`)
      .digest("hex");
  }

  // Fallback bound deterministically to the provisioned Firebase project so tokens
  // issued by one Cloud Run container verify cleanly on another container.
  let fallbackSeed = "";
  try {
    const raw = readFileSync(join(process.cwd(), "firebase-applet-config.json"), "utf8");
    const parsed = JSON.parse(raw) as {
      projectId?: unknown;
      appId?: unknown;
      firestoreDatabaseId?: unknown;
    };
    fallbackSeed = [parsed.projectId, parsed.appId, parsed.firestoreDatabaseId]
      .filter((v): v is string => typeof v === "string" && v.length > 0)
      .join(":");
  } catch {
    fallbackSeed = process.env.OPTIMA_AUTH_PROJECT_ID ?? "optima-local-dev";
  }

  return createHash("sha256")
    .update(`optima-password-setup-v1:${fallbackSeed || "optima-local-dev"}`)
    .digest("hex");
}

function signBody(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("base64url");
}

export function hashSetupToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function createPasswordSetupToken(input: {
  email: string;
  role: "ADMIN" | "USER";
  ttlHours?: number;
}): {
  token: string;
  tokenHash: string;
  createdAt: string;
  expiresAt: string;
  jti: string;
} {
  const email = normalizeEmailAddress(input.email);
  const ttlHours = Math.max(1, Math.min(72, input.ttlHours ?? DEFAULT_TTL_HOURS));
  const iat = Date.now();
  const exp = iat + ttlHours * 60 * 60 * 1000;
  const jti = randomBytes(16).toString("hex");
  const payload: SetupTokenPayload = {
    v: 1,
    email,
    role: input.role === "ADMIN" ? "ADMIN" : "USER",
    iat,
    exp,
    jti,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const body = `v1.${encoded}`;
  const sig = signBody(body, resolveTokenSigningSecret());
  const token = `${body}.${sig}`;
  return {
    token,
    tokenHash: hashSetupToken(token),
    createdAt: new Date(iat).toISOString(),
    expiresAt: new Date(exp).toISOString(),
    jti,
  };
}

export async function isSetupTokenConsumed(tokenHash: string): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(tokenHash)) return true;
  try {
    const obj = await env.BUCKET.get(`${USED_TOKEN_PREFIX}${tokenHash}.json`);
    return Boolean(obj);
  } catch {
    return false;
  }
}

export async function markSetupTokenConsumed(
  tokenHash: string,
  email: string,
): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(tokenHash)) return;
  try {
    await env.BUCKET.put(
      `${USED_TOKEN_PREFIX}${tokenHash}.json`,
      JSON.stringify({
        tokenHash,
        email: normalizeEmailAddress(email),
        usedAt: new Date().toISOString(),
      }),
      { httpMetadata: { contentType: "application/json" } },
    );
  } catch {
    // Best-effort marker if local bucket is unavailable.
  }
}

export async function verifyPasswordSetupToken(
  token: string,
  now = Date.now(),
): Promise<VerifiedSetupToken> {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > 1024) {
    return { ok: false, code: "EXPIRED_OR_INVALID" };
  }
  const parts = trimmed.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") {
    return { ok: false, code: "EXPIRED_OR_INVALID" };
  }
  const [version, encoded, providedSig] = parts;
  if (!encoded || !providedSig || !/^[-_A-Za-z0-9]+$/.test(providedSig)) {
    return { ok: false, code: "EXPIRED_OR_INVALID" };
  }

  const expectedSig = signBody(`${version}.${encoded}`, resolveTokenSigningSecret());
  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, code: "EXPIRED_OR_INVALID" };
  }

  let parsed: Partial<SetupTokenPayload>;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Partial<SetupTokenPayload>;
  } catch {
    return { ok: false, code: "EXPIRED_OR_INVALID" };
  }

  const email = typeof parsed.email === "string" ? normalizeEmailAddress(parsed.email) : "";
  const role: "ADMIN" | "USER" = parsed.role === "ADMIN" ? "ADMIN" : "USER";
  if (
    parsed.v !== 1 ||
    !email ||
    !isAllowedCorporateEmail(email) ||
    typeof parsed.exp !== "number" ||
    typeof parsed.iat !== "number" ||
    typeof parsed.jti !== "string" ||
    !/^[a-f0-9]{32}$/.test(parsed.jti) ||
    parsed.exp <= now ||
    parsed.iat > now + 60_000
  ) {
    return { ok: false, code: "EXPIRED_OR_INVALID" };
  }

  const tokenHash = hashSetupToken(trimmed);
  if (await isSetupTokenConsumed(tokenHash)) {
    return { ok: false, code: "EXPIRED_OR_INVALID" };
  }

  return {
    ok: true,
    email,
    role,
    jti: parsed.jti,
    tokenHash,
    expiresAt: new Date(parsed.exp).toISOString(),
  };
}
