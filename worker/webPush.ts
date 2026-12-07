// RFC 8291 (aes128gcm) + RFC 8292 (VAPID ES256) Web Push delivery for
// iOS Home Screen PWAs (Apple APNs), Android Chrome (FCM), and Windows Desktop browsers.

export interface PushSubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  platform: string;
}

export interface WebPushPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  tag?: string;
  url?: string;
  kind?: string;
  notificationId?: string;
}

export interface VapidKeyRecord {
  publicKey: string;
  privateJwk: string;
  subject: string;
}

const textEncoder = new TextEncoder();

export function toBase64Url(input: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < input.length; i++) {
    binary += String.fromCharCode(input[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function fromBase64Url(input: string): Uint8Array<ArrayBuffer> {
  const clean = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
  const raw = atob(clean + pad);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

export async function getOrCreateVapidKeys(env: Env): Promise<VapidKeyRecord> {
  const existing = await env.DB.prepare(
    "SELECT public_key, private_jwk, subject FROM push_vapid_keys WHERE id = 1",
  ).first<{ public_key: string; private_jwk: string; subject: string }>();

  if (existing) {
    return {
      publicKey: existing.public_key,
      privateJwk: existing.private_jwk,
      subject: existing.subject,
    };
  }

  const pair = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;

  const [rawPub, privJwk] = await Promise.all([
    crypto.subtle.exportKey("raw", pair.publicKey),
    crypto.subtle.exportKey("jwk", pair.privateKey),
  ]);

  const publicKey = toBase64Url(new Uint8Array(rawPub as ArrayBuffer));
  const privateJwk = JSON.stringify(privJwk);
  const subject = "mailto:notifications@vivid.app";

  await env.DB.prepare(
    "INSERT OR IGNORE INTO push_vapid_keys (id, public_key, private_jwk, subject, created_at) VALUES (1, ?, ?, ?, ?)",
  )
    .bind(publicKey, privateJwk, subject, Date.now())
    .run();

  const saved = await env.DB.prepare(
    "SELECT public_key, private_jwk, subject FROM push_vapid_keys WHERE id = 1",
  ).first<{ public_key: string; private_jwk: string; subject: string }>();

  return {
    publicKey: saved?.public_key ?? publicKey,
    privateJwk: saved?.private_jwk ?? privateJwk,
    subject: saved?.subject ?? subject,
  };
}

async function buildVapidAuthHeader(
  endpoint: string,
  vapid: VapidKeyRecord,
): Promise<string> {
  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const headerB64 = toBase64Url(textEncoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const payloadB64 = toBase64Url(
    textEncoder.encode(JSON.stringify({ aud, exp, sub: vapid.subject })),
  );
  const unsigned = `${headerB64}.${payloadB64}`;

  const jwk = JSON.parse(vapid.privateJwk) as JsonWebKey;
  const signingKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    textEncoder.encode(unsigned),
  );
  const jwt = `${unsigned}.${toBase64Url(new Uint8Array(sigBuf))}`;
  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

async function hkdfBits(
  ikmBytes: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  bitLength: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const ikmKey = await crypto.subtle.importKey("raw", ikmBytes, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    ikmKey,
    bitLength,
  );
  return new Uint8Array(bits);
}

export async function encryptWebPushPayload(
  payloadJson: string,
  uaPublicB64: string,
  authSecretB64: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = fromBase64Url(uaPublicB64);
  const authSecret = fromBase64Url(authSecretB64);

  const asKeys = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;

  const asPublic = new Uint8Array(
    (await crypto.subtle.exportKey("raw", asKeys.publicKey)) as ArrayBuffer,
  );
  const uaKey = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      asKeys.privateKey,
      256,
    ),
  );

  // RFC 8291 §3.3 IKM derivation
  const authInfo = concatBytes(textEncoder.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdfBits(sharedSecret, authSecret, authInfo, 256);

  // Content key & nonce via random 16-byte salt
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);

  const [cekBytes, nonce] = await Promise.all([
    hkdfBits(ikm, salt, concatBytes(textEncoder.encode("Content-Encoding: aes128gcm\0")), 128),
    hkdfBits(ikm, salt, concatBytes(textEncoder.encode("Content-Encoding: nonce\0")), 96),
  ]);

  const aesKey = await crypto.subtle.importKey(
    "raw",
    cekBytes,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );

  // Last record delimiter 0x02 per RFC 8188 §2
  const plaintext = concatBytes(textEncoder.encode(payloadJson), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce, tagLength: 128 }, aesKey, plaintext),
  );

  const header = new Uint8Array(new ArrayBuffer(21 + asPublic.length));
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublic.length;
  header.set(asPublic, 21);

  return concatBytes(header, ciphertext);
}

export async function sendWebPushNotification(
  env: Env,
  subscription: PushSubscriptionRow,
  payload: WebPushPayload,
  vapid?: VapidKeyRecord,
): Promise<{ ok: boolean; status: number }> {
  let endpointOrigin: string;
  try {
    const u = new URL(subscription.endpoint);
    if (u.protocol !== "https:" && u.protocol !== "http:") {
      return { ok: false, status: 400 };
    }
    endpointOrigin = u.origin;
  } catch {
    return { ok: false, status: 400 };
  }
  void endpointOrigin;

  const keys = vapid ?? (await getOrCreateVapidKeys(env));
  const [authorization, body] = await Promise.all([
    buildVapidAuthHeader(subscription.endpoint, keys),
    encryptWebPushPayload(JSON.stringify(payload), subscription.p256dh, subscription.auth),
  ]);

  const res = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      Authorization: authorization,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "high",
    },
    body,
  });

  if (res.status === 404 || res.status === 410) {
    await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?")
      .bind(subscription.id)
      .run();
  }

  return { ok: res.ok, status: res.status };
}
