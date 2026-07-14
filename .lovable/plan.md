
# Migração dYdX → Hyperliquid

Baseado nas suas respostas: **testnet + mainnet**, **sem hedge** (força `hedge_mode=false`), **mapper de símbolos no cliente** (`BTCUSDT` → `BTC`), **apagar código dYdX**.

## Por que Hyperliquid é mais simples que dYdX

- API REST pura JSON. Ordens são `POST /exchange` com payload assinado via EIP-712 (secp256k1 + keccak256 — libs padrão, funciona em Deno sem SDK pesado).
- Sem gRPC, sem Cosmos SDK, sem protobuf. Sem SDK npm obrigatório.
- Leituras (mercado, posições, ordens) em `POST /info` com `{"type": "..."}` — também sem auth.

## Escopo

### 1. Migração DB
- `exchange_credentials.exchange` CHECK: trocar `('bybit','bitget','dydx')` → `('hyperliquid')` (apaga registros dYdX/Bitget/Bybit legados — testnet-only até agora).
- Renomear coluna `dydx_address` → `wallet_address` (endereço EVM `0x...` do dono da conta na Hyperliquid).
- `api_key` continua guardando a **private key da API Wallet** (hex `0x...` de 64 chars).
- `api_secret` e `api_passphrase` continuam nullable/legado.

### 2. Novo shared client `hyperliquid-client.ts`
Substitui `bybit-client.ts` e (o não-criado) `dydx-client.ts`. Funções:
- `getInfoBase(env)` / `getExchangeBase(env)` — URLs testnet vs mainnet
- `getMeta(env)` — tickSize/szDecimals de cada asset (cache 1h)
- `getCandles(env, coin, interval, startMs)` — POST `/info` `{type:"candleSnapshot", req:{coin,interval,startTime,endTime}}`
- `getMarkPrice(env, coin)` — POST `/info` `{type:"allMids"}`
- `getUserState(env, address)` — POST `/info` `{type:"clearinghouseState", user:address}` → margem, posições
- `getOpenOrders(env, address)` — POST `/info` `{type:"openOrders", user:address}`
- `placeOrder(creds, env, { coin, isBuy, sz, limitPx, orderType, reduceOnly })` — assina action com EIP-712, POST `/exchange`
- `cancelOrder(creds, env, coin, oid)`
- `closePosition(creds, env, coin)` — market reduce-only

O client encapsula assinatura EIP-712 usando `@noble/curves` (secp256k1) + `@noble/hashes` (keccak256) via `npm:` — libs pequenas, funcionam liso em Deno.

### 3. Reescrever `simfill.ts`
`getKlines1m` vira POST `/info` com `candleSnapshot`. Ajustar taxas (`taker: 0.00045, maker: 0.00015`).

### 4. Reescrever `native-exec.ts`
- Símbolo mapper: `BTCUSDT` → `BTC`, `ETHUSDT` → `ETH`, etc. (strip `USDT`).
- Preço/qty step: vem do `meta` endpoint (`szDecimals`, tickSize inferido).
- Sem hedge nativo: fecha posição contrária antes de abrir nova (net-off implícito da Hyperliquid).
- TP/SL: ordens condicionais `trigger` (`tpsl: "tp"` / `"sl"`).
- Reconcile: parse `clearinghouseState.assetPositions[]`.

### 5. Edge functions
`engine-tick`, `close-coin`, `close-all`, `backfill-pnl`: swap imports `bybit-client` → `hyperliquid-client`, tipo `BybitCreds` → `HyperliquidCreds`.

### 6. Frontend
- `credenciais.tsx`:
  - Form campos: `label`, `env` (testnet/mainnet), `wallet_address` (0x… EVM), `api_private_key` (0x… 64 chars).
  - Remove `api_secret`, `api_passphrase`, `dydx_address`.
  - Instruções: "gere em https://app.hyperliquid.xyz/API (ou testnet: https://app.hyperliquid-testnet.xyz/API)".
- `portfolio.$id.tsx` / `portfolio.$id.coin.$symbol.tsx`: labels "dYdX" → "Hyperliquid". Display de símbolo continua `BTCUSDT` internamente (mapper só na hora de chamar API).
- `new.tsx`: se `portfolio.credential.exchange === 'hyperliquid'`, força `hedge_mode = false` no form (checkbox desabilitado + tooltip explicando).

### 7. Deletar código dYdX
- `.lovable/plan.md` — reescreve como Hyperliquid.
- Remove qualquer arquivo/import `dydx-client.ts` (não chegou a existir).
- `bybit-client.ts` — deletar após migrar imports.

### 8. Proxy
Hyperliquid não bloqueia por região no meu conhecimento. Chamada server-side (edge function), sem CORS problem. **Não vou passar por proxy inicialmente** — se der bloqueio, adiciono rota `hyperliquid` no worker/vps depois.

### 9. Secrets
Nenhum novo secret. `BYBIT_PROXY_*` fica no ambiente sem uso (evita churn de config).

## Fase 2 (só quando o ciclo end-to-end estiver funcionando em testnet)
Já estava no plano anterior: refinamento de TP/SL condicional, ordens escalonadas, otimizador de grade, dashboard de fills. **Não faz parte desta migração.**

## Ordem de execução

1. Migração DB (schema + CHECK + rename column).
2. Escrever `hyperliquid-client.ts` (com assinatura EIP-712 testada em unit local).
3. Adaptar `native-exec.ts` + `simfill.ts`.
4. Trocar imports em `engine-tick`/`close-coin`/`close-all`/`backfill-pnl`, deletar `bybit-client.ts`.
5. Atualizar telas `credenciais.tsx` / `portfolio.*` / `new.tsx`.
6. Você: gerar API Wallet no Hyperliquid **testnet**, pegar faucet USDC, cadastrar credencial, testar 1 ciclo end-to-end.
7. Cadastrar credencial mainnet, testar com valor pequeno.

## Riscos

- Assinatura EIP-712 da Hyperliquid tem um formato específico (`{action, nonce, vaultAddress}` + hash com prefixo `\x19\x01`). Vou seguir a documentação oficial (https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing).
- Testnet às vezes tem downtime; se der, testamos direto na mainnet com valor mínimo.
- Taxa taker 0.045% é maior que Bybit (0.055%) mas menor que dYdX v4 (0.05% aprox) — ajustar `feeUsd` no `simfill.ts`.

## Confirma pra eu começar pelo passo 1 (migração DB)?
