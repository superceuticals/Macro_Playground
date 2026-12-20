/**
 * AES-256-GCM for the backend's `/enc/` transport: the same scheme as the
 * backend's middleware/encryption.js and SAASPanel's `_services/_crypto.ts`.
 *
 * Request bodies go out as `{ encryptedPayload: { iv, encryptedData, authTag } }`;
 * responses (errors too) come back as a bare `{ iv, encryptedData, authTag }`.
 */
export type HexString = string;
export interface EncryptedObject {
  iv: HexString;
  encryptedData: HexString;
  authTag: HexString;
}
export interface EncryptedEnvelope {
  encryptedPayload: EncryptedObject;
}

const hexToBytes = (hex: string) =>
  new Uint8Array((hex.match(/.{1,2}/g) ?? []).map((b) => parseInt(b, 16)));
const bytesToHex = (bytes: ArrayLike<number>) =>
  Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
/** An ArrayBuffer covering exactly the view's bytes. */
const toArrayBuffer = (view: Uint8Array) =>
  view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength) as ArrayBuffer;

/**
 * Read via a literal `process.env.NEXT_PUBLIC_SECRET_KEY` so Next inlines it at
 * build time; resolved lazily so importing this module never throws.
 */
function getSecretKey(): HexString {
  const key = process.env.NEXT_PUBLIC_SECRET_KEY;
  if (!key || !/^[0-9a-fA-F]{64}$/.test(key)) {
    throw new Error(
      "NEXT_PUBLIC_SECRET_KEY must be set to a 64-char hex string (the backend's ENCRYPTION_KEY). See .env.example."
    );
  }
  return key;
}

/** Web Crypto's `subtle` exists only on HTTPS or http://localhost. */
function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Open this app over HTTPS or http://localhost: browser encryption is unavailable on plain http.");
  }
  return subtle;
}

async function importKey(usage: KeyUsage) {
  return getSubtle().importKey("raw", toArrayBuffer(hexToBytes(getSecretKey())), { name: "AES-GCM" }, false, [usage]);
}

export async function encryptData<T = unknown>(data: T): Promise<EncryptedEnvelope> {
  const iv = crypto.getRandomValues(new Uint8Array(16));
  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const sealed = new Uint8Array(
    await getSubtle().encrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv), tagLength: 128 },
      await importKey("encrypt"),
      toArrayBuffer(plaintext)
    )
  );
  return {
    encryptedPayload: {
      iv: bytesToHex(iv),
      encryptedData: bytesToHex(sealed.slice(0, -16)),
      authTag: bytesToHex(sealed.slice(-16)),
    },
  };
}

export async function decryptData<T = unknown>({ iv, encryptedData, authTag }: EncryptedObject): Promise<T> {
  const cipher = hexToBytes(encryptedData);
  const tag = hexToBytes(authTag);
  const withTag = new Uint8Array(cipher.length + tag.length);
  withTag.set(cipher, 0);
  withTag.set(tag, cipher.length);
  const plain = await getSubtle().decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(hexToBytes(iv)), tagLength: 128 },
    await importKey("decrypt"),
    toArrayBuffer(withTag)
  );
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

// ---------------------------------------------------------------------------
// Wire helpers (from SAASPanel's utils/cryptoApiHelpers.ts)
// ---------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

const asEncrypted = (v: unknown): EncryptedObject | null => {
  if (!isRecord(v) || typeof v.iv !== "string" || typeof v.authTag !== "string") return null;
  const data = typeof v.encryptedData === "string" ? v.encryptedData : typeof v.data === "string" ? v.data : "";
  return data ? { iv: v.iv, authTag: v.authTag, encryptedData: data } : null;
};

/** The encrypted object in a wire body, bare or wrapped in `encryptedPayload`. */
export const pickEncryptedPayload = (wire: unknown): EncryptedObject | null =>
  asEncrypted(wire) ?? (isRecord(wire) ? asEncrypted(wire.encryptedPayload) : null);

/** Decrypts an encrypted body; passes a plaintext one (a 401 from auth) through. */
export async function decryptIfEncrypted<T>(wire: unknown): Promise<T> {
  const encrypted = pickEncryptedPayload(wire);
  return encrypted ? decryptData<T>(encrypted) : (wire as T);
}

/** `message` or `msg` from an error body, whichever the server sent. */
export const extractWireMessage = (raw: unknown): string | undefined => {
  // A bare string body is a message, unless it is an HTML error page (a proxy 502).
  if (typeof raw === "string") return raw.trim() && !raw.trim().startsWith("<") ? raw : undefined;
  if (!isRecord(raw)) return undefined;
  for (const key of ["message", "msg"] as const) {
    const v = raw[key];
    if (typeof v === "string" && v.trim()) return v;
  }
  if (isRecord(raw.error) && typeof raw.error.message === "string") return raw.error.message;
  return undefined;
};
