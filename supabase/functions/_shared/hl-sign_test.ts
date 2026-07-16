// Vetores canônicos do hyperliquid-python-sdk (tests/signing_test.py).
// Se qualquer um destes quebrar, NÃO deploy ordens reais — a assinatura
// não valeria e a Hyperliquid rejeitaria (ou pior: aceitaria uma ação
// diferente da esperada).
//
// Rodar: supabase--test_edge_functions com filtro "hl-sign".
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { actionHash, bytesToHex, signL1Action } from "./hl-sign.ts";

const TEST_KEY = "0x0123456789012345678901234567890123456789012345678901234567890123";

// Python `to_hex` corta zeros à esquerda; nosso r/s vem zero-paddeado a 64 hex.
// Normaliza ambos removendo "0x" e zeros à esquerda para comparação segura.
function normHex(h: string): string {
  const clean = h.toLowerCase().replace(/^0x/, "").replace(/^0+/, "");
  return clean === "" ? "0" : clean;
}

Deno.test("V1 · action_hash (connectionId) — ETH order Ioc @ nonce 1677777606040", () => {
  // De tests/signing_test.py::test_phantom_agent_creation_matches_production
  // Espera: 0x0fcbeda5ae3c4950a548021552a4fea2226858c4453571bf3f24ba017eac2908
  const orderAction = {
    type: "order",
    orders: [{
      a: 4,
      b: true,
      p: "1670.1",
      s: "0.0147",
      r: false,
      t: { limit: { tif: "Ioc" } },
    }],
    grouping: "na",
  };
  const h = actionHash(orderAction, 1677777606040, null, null);
  assertEquals(
    bytesToHex(h),
    "0x0fcbeda5ae3c4950a548021552a4fea2226858c4453571bf3f24ba017eac2908",
  );
});

Deno.test("V2 · signL1Action — dummy sem vault (mainnet + testnet)", () => {
  // De test_l1_action_signing_matches. `float_to_int_for_hashing(1000) = 1000*10^8 = 100_000_000_000`.
  const action = { type: "dummy", num: 100_000_000_000 };
  const main = signL1Action(TEST_KEY, action, 0, null, true, null);
  assertEquals(normHex(main.r), normHex("0x53749d5b30552aeb2fca34b530185976545bb22d0b3ce6f62e31be961a59298"));
  assertEquals(normHex(main.s), normHex("0x755c40ba9bf05223521753995abb2f73ab3229be8ec921f350cb447e384d8ed8"));
  assertEquals(main.v, 27);
  const test = signL1Action(TEST_KEY, action, 0, null, false, null);
  assertEquals(normHex(test.r), normHex("0x542af61ef1f429707e3c76c5293c80d01f74ef853e34b76efffcb57e574f9510"));
  assertEquals(normHex(test.s), normHex("0x17b8b32f086e8cdede991f1e2c529f5dd5297cbe8128500e00cbaf766204a613"));
  assertEquals(test.v, 28);
});

Deno.test("V3 · signL1Action — order ETH Gtc @ nonce 0 (mainnet)", () => {
  // De test_l1_action_signing_order_matches
  const orderAction = {
    type: "order",
    orders: [{ a: 1, b: true, p: "100", s: "100", r: false, t: { limit: { tif: "Gtc" } } }],
    grouping: "na",
  };
  const main = signL1Action(TEST_KEY, orderAction, 0, null, true, null);
  assertEquals(normHex(main.r), normHex("0xd65369825a9df5d80099e513cce430311d7d26ddf477f5b3a33d2806b100d78e"));
  assertEquals(normHex(main.s), normHex("0x2b54116ff64054968aa237c20ca9ff68000f977c93289157748a3162b6ea940e"));
  assertEquals(main.v, 28);
});

Deno.test("V4 · signL1Action — dummy COM vault (mainnet + testnet)", () => {
  // De test_l1_action_signing_matches_with_vault
  const action = { type: "dummy", num: 100_000_000_000 };
  const vault = "0x1719884eb866cb12b2287399b15f7db5e7d775ea";
  const main = signL1Action(TEST_KEY, action, 0, vault, true, null);
  assertEquals(normHex(main.r), normHex("0x3c548db75e479f8012acf3000ca3a6b05606bc2ec0c29c50c515066a326239"));
  assertEquals(normHex(main.s), normHex("0x4d402be7396ce74fbba3795769cda45aec00dc3125a984f2a9f23177b190da2c"));
  assertEquals(main.v, 28);
  const test = signL1Action(TEST_KEY, action, 0, vault, false, null);
  assertEquals(normHex(test.r), normHex("0xe281d2fb5c6e25ca01601f878e4d69c965bb598b88fac58e475dd1f5e56c362b"));
  assertEquals(normHex(test.s), normHex("0x7ddad27e9a238d045c035bc606349d075d5c5cd00a6cd1da23ab5c39d4ef0f60"));
  assertEquals(test.v, 27);
});
