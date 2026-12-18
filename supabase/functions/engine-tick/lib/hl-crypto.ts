// AES-256-GCM em repouso para a private key da agent wallet Hyperliquid.
// Formato armazenado: "v2:<iv_b64>:<ct_b64>" onde ct = AES-GCM(plaintext="0x<64 hex>")
// Master key: HL_ENCRYPTION_KEY (64 chars hex → 32 bytes).
//
// A chave só é decifrada em memória dentro do tick; nunca volta em plaintext
// para o cliente nem é logada. Legacy v1 (plaintext) é aceita SOMENTE em testnet
// e recifrada silenciosamente no primeiro uso (loadCreds).

const MASTER_RAW = Deno.env.get("HL_ENCRYPTION_KEY") ?? "";

let _key: CryptoKey | null = null;
async function getMasterKey(): Promise<CryptoKey> {
  if (_key) return _key;
  if (!MASTER_RAW || MASTER_RAW.length < 16) {
    throw new Error("HL_ENCRYPTION_KEY ausente ou muito curta (>=16 chars)");
  }
  // Deriva 32 bytes por SHA-256 do valor bruto do secret — aceita qualquer
  // formato (hex, base64, alfanumérico) desde que o valor permaneça constante.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(MASTER_RAW));
  _key = await crypto.subtle.importKey("raw", new Uint8Array(digest), "AES-GCM", false, ["encrypt", "decrypt"]);
  return _key;
}

function b64enc(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}
function b64dec(s: string): Uint8Array {
  const bin = atob(s);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < b.length; i++) b[i] = bin.charCodeAt(i);
  return b;
}

export async function encryptV2(plaintext: string): Promise<string> {
  const k = await getMasterKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, new TextEncoder().encode(plaintext)),
  );
  return `v2:${b64enc(iv)}:${b64enc(ct)}`;
}

export async function decryptV2(stored: string): Promise<string> {
  if (!stored.startsWith("v2:")) throw new Error("ciphertext não é v2");
  const parts = stored.split(":");
  if (parts.length !== 3) throw new Error("ciphertext v2 mal-formado");
  const k = await getMasterKey();
  const iv = b64dec(parts[1]);
  const ct = b64dec(parts[2]);
  const pt = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv }, k, ct),
  );
  return new TextDecoder().decode(pt);
}

// Retorna plaintext dado (armazenado, version). v1 = plaintext legado.
export async function decryptStoredKey(stored: string, version: number): Promise<string> {
  if (Number(version) >= 2) return decryptV2(stored);
  return stored;
}
