// Hyperliquid L1 action signer (EIP-712) para Deno edge functions.
//
// Equivalente 1:1 do hyperliquid-python-sdk `signing.py`:
//   action_hash(action, vault, nonce, expiresAfter) =
//     keccak256( msgpack(action) || nonce.to_bytes(8,"big") || (0x00 se vault==None else 0x01||addr) || (0x00||expires.to_bytes(8,"big"))? )
//   phantom_agent = { source: "a" (mainnet) | "b" (testnet), connectionId: action_hash }
//   digest = EIP-712 do domain {name:"Exchange", version:"1", chainId:1337, verifyingContract:0x0}
//            e struct Agent {string source, bytes32 connectionId}
//   sig = secp256k1(privKey).sign(digest)  → { r, s, v = recovery+27 }
//
// Validação: hl-sign_test.ts confere 4 vetores canônicos do repo oficial da HL,
// incluindo action_hash puro (connectionId byte-a-byte) e assinaturas r/s/v.

import { encode as msgpackEncode } from "https://esm.sh/@msgpack/msgpack@3.0.0-beta2";
import { keccak_256 } from "https://esm.sh/@noble/hashes@1.4.0/sha3";
import { secp256k1 } from "https://esm.sh/@noble/curves@1.4.0/secp256k1";

const ENC = new TextEncoder();

export function hexToBytes(hex: string): Uint8Array {
  const h = hex.startsWith("0x") || hex.startsWith("0X") ? hex.slice(2) : hex;
  if (h.length % 2 !== 0) throw new Error(`hex ímpar: ${hex}`);
  const b = new Uint8Array(h.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return b;
}
export function bytesToHex(b: Uint8Array): string {
  return "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function u64BE(n: number | bigint): Uint8Array {
  const b = new Uint8Array(8);
  let v = BigInt(n);
  for (let i = 7; i >= 0; i--) { b[i] = Number(v & 0xffn); v >>= 8n; }
  return b;
}
function u256BE(n: number | bigint): Uint8Array {
  const b = new Uint8Array(32);
  let v = BigInt(n);
  for (let i = 31; i >= 0; i--) { b[i] = Number(v & 0xffn); v >>= 8n; }
  return b;
}

// EIP-712 type hashes
const DOMAIN_TYPEHASH = keccak_256(
  ENC.encode("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
);
const AGENT_TYPEHASH = keccak_256(ENC.encode("Agent(string source,bytes32 connectionId)"));

function computeDomainSeparator(): Uint8Array {
  const buf = new Uint8Array(32 * 5);
  buf.set(DOMAIN_TYPEHASH, 0);
  buf.set(keccak_256(ENC.encode("Exchange")), 32);
  buf.set(keccak_256(ENC.encode("1")), 64);
  buf.set(u256BE(1337), 96);
  buf.set(new Uint8Array(32), 128); // verifyingContract = 0x0…
  return keccak_256(buf);
}
const DOMAIN_SEP = computeDomainSeparator();

function agentStructHash(source: "a" | "b", connectionId: Uint8Array): Uint8Array {
  const buf = new Uint8Array(32 * 3);
  buf.set(AGENT_TYPEHASH, 0);
  buf.set(keccak_256(ENC.encode(source)), 32);
  buf.set(connectionId, 64);
  return keccak_256(buf);
}

// action_hash — equivalente ao Python SDK (signing.py:174).
export function actionHash(
  action: unknown,
  nonce: number | bigint,
  vaultAddress: string | null,
  expiresAfter: number | bigint | null = null,
): Uint8Array {
  const packed = msgpackEncode(action);
  const nb = u64BE(nonce);
  const parts: Uint8Array[] = [packed as Uint8Array, nb];
  if (vaultAddress == null) {
    parts.push(new Uint8Array([0x00]));
  } else {
    parts.push(new Uint8Array([0x01]));
    parts.push(hexToBytes(vaultAddress));
  }
  if (expiresAfter != null) {
    parts.push(new Uint8Array([0x00]));
    parts.push(u64BE(expiresAfter));
  }
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return keccak_256(out);
}

export function eip712L1Digest(actionHashBytes: Uint8Array, isMainnet: boolean): Uint8Array {
  const structHash = agentStructHash(isMainnet ? "a" : "b", actionHashBytes);
  const buf = new Uint8Array(2 + 32 + 32);
  buf[0] = 0x19; buf[1] = 0x01;
  buf.set(DOMAIN_SEP, 2);
  buf.set(structHash, 34);
  return keccak_256(buf);
}

export type L1Signature = { r: string; s: string; v: number };

export function signL1Action(
  privateKeyHex: string,
  action: unknown,
  nonce: number | bigint,
  vaultAddress: string | null,
  isMainnet: boolean,
  expiresAfter: number | bigint | null = null,
): L1Signature {
  const ah = actionHash(action, nonce, vaultAddress, expiresAfter);
  const digest = eip712L1Digest(ah, isMainnet);
  const pk = hexToBytes(privateKeyHex);
  // lowS: false — Hyperliquid Python SDK NÃO força lowS; deixa a lib do eth_account decidir.
  // O recovery id sai natural do secp256k1; a v=27+rec bate com os vetores.
  const sig = secp256k1.sign(digest, pk, { lowS: false });
  return {
    r: "0x" + sig.r.toString(16).padStart(64, "0"),
    s: "0x" + sig.s.toString(16).padStart(64, "0"),
    v: (sig.recovery ?? 0) + 27,
  };
}
