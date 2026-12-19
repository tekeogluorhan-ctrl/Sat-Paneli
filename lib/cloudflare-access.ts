import { createRemoteJWKSet, jwtVerify } from "jose";

type KeySet = ReturnType<typeof createRemoteJWKSet>;
let cached: {issuer: string; keys: KeySet} | undefined;

function publicKeys(issuer: string): KeySet {
  if (cached?.issuer !== issuer) {
    cached = {issuer, keys: createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer))};
  }
  return cached.keys;
}

export async function cloudflareAccessIdentity(token: string | null, teamUrl?: string, audience?: string) {
  const issuer = teamUrl?.trim().replace(/\/$/, "");
  const expectedAudience = audience?.trim();
  if (!token || !issuer || !expectedAudience || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)) return null;

  try {
    const {payload} = await jwtVerify(token, publicKeys(issuer), {
      issuer,
      audience: expectedAudience,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub", "email"],
      clockTolerance: 5,
    });
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    if (payload.type !== "app" || !email || !payload.sub) return null;
    return {email, userId: "cloudflare-access:" + payload.sub};
  } catch {
    return null;
  }
}
