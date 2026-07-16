// Recebe { label, env, wallet_address, api_key } do frontend, valida, criptografa
// a private key da agent wallet com AES-256-GCM (HL_ENCRYPTION_KEY), e grava em
// exchange_credentials com api_key_version=2. Nunca ecoa a chave. RLS: o INSERT
// vai com service role, mas amarrado ao user_id do JWT do requisitante.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { encryptV2 } from "../_shared/hl-crypto.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};

const cleanHexInput = (value: string) => value.replace(/[\s\u200B-\u200D\uFEFF]+/g, "");
const evmAddressRegex = /^0x[0-9a-f]{40}$/i;
const privateKeyRegex = /^[0-9a-f]{64}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const auth = req.headers.get("Authorization") ?? "";
    if (!auth.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "sem autorização" }), { status: 401, headers: CORS });
    }
    const token = auth.replace(/^Bearer\s+/i, "");
    const sb = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const { data: userRes, error: uerr } = await sb.auth.getUser(token);
    if (uerr || !userRes?.user) {
      return new Response(JSON.stringify({ error: "sessão inválida" }), { status: 401, headers: CORS });
    }
    const uid = userRes.user.id;

    const body = await req.json().catch(() => ({}));
    const { label, env, wallet_address, api_key } = body ?? {};
    if (!label || !env || !wallet_address || !api_key) {
      return new Response(JSON.stringify({ error: "faltam campos: label, env, wallet_address, api_key" }), { status: 400, headers: CORS });
    }
    if (env !== "testnet" && env !== "mainnet") {
      return new Response(JSON.stringify({ error: "env deve ser testnet ou mainnet" }), { status: 400, headers: CORS });
    }
    const addr = cleanHexInput(String(wallet_address)).toLowerCase();
    if (!evmAddressRegex.test(addr)) {
      return new Response(JSON.stringify({ error: "wallet_address inválido (0x + 40 hex)" }), { status: 400, headers: CORS });
    }
    const pkClean = cleanHexInput(String(api_key)).replace(/^0x/i, "");
    if (!privateKeyRegex.test(pkClean)) {
      return new Response(JSON.stringify({ error: "api_key precisa ter 64 chars hex" }), { status: 400, headers: CORS });
    }

    const ciphertext = await encryptV2(`0x${pkClean.toLowerCase()}`);

    const { data, error } = await sb.from("exchange_credentials").insert({
      user_id: uid,
      label: String(label).trim(),
      exchange: "hyperliquid",
      env,
      api_key: ciphertext,
      api_key_version: 2,
      api_secret: "",
      api_passphrase: null,
      wallet_address: addr,
    }).select("id").maybeSingle();

    if (error) {
      return new Response(JSON.stringify({ error: error.message }), { status: 400, headers: CORS });
    }
    return new Response(JSON.stringify({ ok: true, id: (data as any)?.id, version: 2 }), { headers: CORS });
  } catch (e: any) {
    return new Response(JSON.stringify({ error: String(e?.message ?? e) }), { status: 500, headers: CORS });
  }
});
