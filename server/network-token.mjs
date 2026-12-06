const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const alphabet = /^[A-Za-z0-9_-]+$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const algorithms = {
  ES256: { key: { name: "ECDSA", namedCurve: "P-256" }, sign: { name: "ECDSA", hash: "SHA-256" } },
  RS256: { key: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, sign: { name: "RSASSA-PKCS1-v1_5" } }
};

export function encodeBase64url(value) {
  return btoa(String.fromCharCode(...value)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decodeBase64url(value) {
  if (!alphabet.test(value)) throw new Error("Invalid token encoding.");
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), character => character.charCodeAt(0));
}

function jsonPart(value) {
  const decoded = JSON.parse(decoder.decode(decodeBase64url(value)));
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) throw new Error("Invalid token contents.");
  return decoded;
}

async function getSigningKey(issuer, header, algorithm, fetcher) {
  const response = await fetcher(issuer + "/.well-known/jwks.json", {
    headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error("Network signing keys are unavailable.");
  const { keys } = await response.json();
  const matching = Array.isArray(keys) ? keys.filter(key => key?.kid === header.kid
    && (!key.alg || key.alg === header.alg) && (!key.use || key.use === "sig")) : [];
  if (matching.length !== 1) throw new Error("Invalid Network signing key.");
  return crypto.subtle.importKey("jwk", matching[0], algorithm, false, ["verify"]);
}

export async function verifyNetworkToken(token, { issuer, clientId, fetcher, verificationKey, now }) {
  if (typeof token !== "string" || token.length > 16_000) throw new Error("Missing Network ID token.");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed Network ID token.");
  const [encodedHeader, encodedClaims, encodedSignature] = parts;
  const header = jsonPart(encodedHeader);
  if (!Object.hasOwn(algorithms, header.alg) || typeof header.kid !== "string" || !header.kid
      || header.kid.length > 200 || Object.hasOwn(header, "crit") || header.b64 === false) {
    throw new Error("Invalid Network token header.");
  }
  const algorithm = algorithms[header.alg];
  const key = verificationKey ?? await getSigningKey(issuer, header, algorithm.key, fetcher);
  const rsa = header.alg === "RS256";
  if (key.algorithm.name !== algorithm.key.name || (rsa && key.algorithm.modulusLength < 2048)
      || (!rsa && key.algorithm.namedCurve !== "P-256")) throw new Error("Unexpected Network key algorithm.");
  const valid = await crypto.subtle.verify(algorithm.sign, key, decodeBase64url(encodedSignature),
    encoder.encode(encodedHeader + "." + encodedClaims));
  if (!valid) throw new Error("Invalid Network token signature.");

  const payload = jsonPart(encodedClaims);
  const audience = typeof payload.aud === "string" ? [payload.aud] : payload.aud;
  const seconds = Math.floor(now() / 1000);
  const tolerance = 10;
  if (payload.iss !== issuer || !Array.isArray(audience) || !audience.every(item => typeof item === "string")
      || !audience.includes(clientId) || (payload.azp !== undefined && payload.azp !== clientId)
      || (audience.length > 1 && payload.azp !== clientId) || typeof payload.sub !== "string" || !UUID.test(payload.sub)
      || !Number.isSafeInteger(payload.iat) || payload.iat > seconds + tolerance || payload.iat < seconds - 600 - tolerance
      || !Number.isSafeInteger(payload.exp) || payload.exp <= seconds - tolerance || payload.exp <= payload.iat
      || (payload.nbf !== undefined && (!Number.isSafeInteger(payload.nbf) || payload.nbf > seconds + tolerance))) {
    throw new Error("Invalid Network token claims.");
  }
  return payload;
}
