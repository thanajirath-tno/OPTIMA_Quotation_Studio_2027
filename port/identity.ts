import { createPublicKey, verify, type JsonWebKey } from "node:crypto";

export type Identity = {
  userId: string;
  email: string;
  displayName: string;
  fullName: string | null;
};

type Key = JsonWebKey & { kid: string };
const issuer = "https://cloud.google.com/iap";
let cache: { keys: Key[]; expires: number } | undefined;
let waiting: Promise<Key[]> | undefined;

async function getKeys() {
  if (cache && cache.expires > Date.now()) return cache.keys;
  if (waiting) return waiting;
  waiting = (async () => {
    const r = await fetch("https://www.gstatic.com/iap/verify/public_key-jwk", {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw Error("IAP keys unavailable");
    const data = (await r.json()) as { keys: Key[] };
    if (!Array.isArray(data.keys)) throw Error("Invalid IAP key set");
    cache = { keys: data.keys, expires: Date.now() + 300_000 };
    return cache.keys;
  })();
  try {
    return await waiting;
  } finally {
    waiting = undefined;
  }
}

const read = (chunk: string) => JSON.parse(Buffer.from(chunk, "base64url").toString("utf8"));

function parse(token: string) {
  if (
    token.length > 8192 ||
    !/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(token)
  ) {
    return null;
  }
  const [header, body, sig] = token.split(".");
  const info = read(header);
  if (info.alg !== "ES256" || typeof info.kid !== "string") return null;
  return { info, body, payload: read(body), input: header + "." + body, sig: Buffer.from(sig, "base64url") };
}

export function verifyIap(
  token: string,
  audience: string,
  keys: Key[],
  now = Date.now() / 1000,
): Identity | null {
  try {
    const parsed = parse(token);
    if (!parsed || !audience || parsed.sig.length !== 64) return null;
    const p = parsed.payload;
    if (
      p.iss !== issuer ||
      p.aud !== audience ||
      !Number.isSafeInteger(p.exp) ||
      !Number.isSafeInteger(p.iat) ||
      p.exp < now - 30 ||
      p.iat > now + 30 ||
      p.exp <= p.iat ||
      p.exp - p.iat > 660 ||
      typeof p.sub !== "string" ||
      !p.sub ||
      typeof p.email !== "string" ||
      !p.email
    ) {
      return null;
    }
    if (p.nbf !== undefined && (!Number.isSafeInteger(p.nbf) || p.nbf > now + 30)) return null;
    const jwk = keys.find((k) => k.kid === parsed.info.kid && k.kty === "EC" && k.crv === "P-256");
    if (
      !jwk ||
      !verify(
        "sha256",
        Buffer.from(parsed.input),
        { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" },
        parsed.sig,
      )
    ) {
      return null;
    }
    const email = p.email.toLowerCase();
    return { email, userId: p.sub, displayName: email, fullName: null };
  } catch {
    return null;
  }
}

export async function verifiedIapUser(requestHeaders: Headers): Promise<Identity | null> {
  const token = requestHeaders.get("x-goog-iap-jwt-assertion");
  const audience = process.env.OPTIMA_IAP_AUDIENCE;
  if (!token || !audience || token.length > 8192) return null;
  try {
    return verifyIap(token, audience, await getKeys());
  } catch {
    return null;
  }
}
