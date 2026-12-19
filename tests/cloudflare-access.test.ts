import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { cloudflareAccessIdentity } from "../lib/cloudflare-access";

test("Cloudflare Access kimliği geçerli uygulama oturumundan çözülür", async () => {
  const issuer = "https://panel-test.cloudflareaccess.com";
  const audience = "panel";
  const {privateKey, publicKey} = await generateKeyPair("RS256", {extractable: true});
  const key = {...await exportJWK(publicKey), kid: "test-key", alg: "RS256"};
  const lookup = mock.method(globalThis, "fetch", async () => Response.json({keys: [key]}));
  const token = (audienceClaim: string, expiration = "3m", type = "app") =>
    new SignJWT({email: " Owner@Example.test ", type})
      .setProtectedHeader({alg: "RS256", kid: key.kid})
      .setIssuer(issuer).setAudience(audienceClaim).setSubject("owner").setExpirationTime(expiration).sign(privateKey);
  try {
    const valid = await token(audience);
    assert.deepEqual(await cloudflareAccessIdentity(valid, issuer, audience), {
      email: "owner@example.test", userId: "cloudflare-access:owner",
    });
    assert.equal(await cloudflareAccessIdentity(null, issuer, audience), null);
    assert.equal(await cloudflareAccessIdentity(valid, issuer, ""), null);
    assert.equal(await cloudflareAccessIdentity(valid, "https://example.test", audience), null);
    assert.equal(await cloudflareAccessIdentity(await token("different-panel"), issuer, audience), null);
    assert.equal(await cloudflareAccessIdentity(await token(audience, "-1m"), issuer, audience), null);
    assert.equal(await cloudflareAccessIdentity(await token(audience, "3m", "org"), issuer, audience), null);
  } finally {
    lookup.mock.restore();
  }
});
