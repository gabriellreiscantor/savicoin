
# Migração Bitget → dYdX v4

## Realidade da API dYdX (diferente do que a screenshot sugere)

dYdX v4 é uma **appchain Cosmos**, não uma CEX com REST autenticado. A tela "API Trading Keys" gera um par (endereço de wallet + chave privada) que atua como *authenticator* on-chain — permite trade em nome do dono da conta, sem poder sacar.

Consequências:

| O que | Como funciona no dYdX v4 |
|---|---|
| Ler preço/candles/posições/ordens | REST público — `https://indexer.dydx.trade/v4/*` (mainnet) e `https://indexer.v4testnet.dydx.exchange/v4/*` (testnet). Sem auth. |
| **Abrir/fechar ordem** | Construir mensagem protobuf `MsgPlaceOrder`, assinar com a chave privada da API key, e **broadcast pra um validator via gRPC/tendermint RPC**. **Não é POST JSON.** |
| Sem SDK | Precisaria replicar sig Cosmos SDK (SECP256k1 + protobuf tx encoding) no Deno — meses de trabalho, alto risco. |
| Com SDK | `@dydxprotocol/v4-client-js` (npm, Node). No Deno edge function via `npm:@dydxprotocol/v4-client-js` — funciona mas puxa muitas deps (protobufjs, long, @cosmjs/*). |

## Escolha técnica

Vou usar `npm:@dydxprotocol/v4-client-js` nas edge functions. Alternativa (reescrever sig do zero) é inviável no prazo desse projeto.

## Escopo

### 1. Schema (migração DB)
- `exchange_credentials`: adicionar `dydx_address text` (endereço `dydx1...` do dono da conta) e reaproveitar `api_key` para guardar a **chave privada da API Trading Key** (hex `0x...`). Remover/deixar `api_secret` e `api_passphrase` como legado (nullable).
- Renomear valores `'bitget'` → `'dydx'` na coluna `exchange`, ou apagar credenciais antigas (testnet-only até agora).
- Enum de `env` continua `testnet | mainnet`.

### 2. Novo shared client `dydx-client.ts`
Substitui `bybit-client.ts` (que ainda tá aí). Funções:
- `getIndexerBase(env)` → URL do indexer
- `getCandles(env, ticker, resolution)` — REST público
- `getMarket(env, ticker)` — meta (tickSize, stepSize, minOrder)
- `getSubaccount(env, address, subaccountNumber=0)` — posições e ordens abertas
- `placeOrder(creds, env, { ticker, side, size, price, type, reduceOnly, tif })` — usa SDK
- `cancelOrder(creds, env, clientId, ticker)`
- `closePosition(creds, env, ticker)` — market reduce-only

O client encapsula: criar `CompositeClient` do SDK, `LocalWallet.fromPrivateKey(hexPrivKey)`, escolher `Network.mainnet()` / `Network.testnet()`.

### 3. Reescrever `native-exec.ts`
Adaptações principais em relação ao Bitget:
- Símbolo: dYdX usa `BTC-USD` (não `BTCUSDT`). Precisa map estático ou config por moeda.
- Preço/qty step: vem do `perpetualMarkets` endpoint (`tickSize`, `stepBaseQuantums`, `stepPrice`).
- Hedge: dYdX é **cross-margin nativo, sem hedge mode**. Long e short simultâneos no mesmo símbolo **não existem** — abrir short num símbolo com long aberto fecha/net-off o long. Isso quebra a estratégia de hedge do projeto. **Precisa decisão do usuário** (ver Perguntas em aberto abaixo).
- TP/SL: dYdX v4 tem ordens condicionais nativas (`STOP_LIMIT`, `TAKE_PROFIT`). Vira 2 ordens separadas reduce-only pós-abertura.
- Reconcile: parsing de `getSubaccount` (positions[], openPerpetualOrders).

### 4. Reescrever `simfill.ts`
Só o `getKlines1m` — endpoint indexer é `/v4/candles/perpetualMarkets/{ticker}?resolution=1MIN`, retorna `{candles: [{startedAt, low, high, open, close, baseTokenVolume, ...}]}`. Muito mais simples que Bitget.

### 5. Edge functions
`engine-tick`, `close-coin`, `close-all`, `backfill-pnl`: trocar imports `bybit-client` → `dydx-client`, `BybitCreds` → `DydxCreds`. Deletar `bybit-client.ts`.

### 6. Frontend
- `credenciais.tsx`: form ganha `dydx_address` + `api_private_key` (obrigatórios), remove `api_secret`/`api_passphrase`. Toast explicando "cole a chave privada gerada em More → API Trading Keys". Link pros docs.
- `portfolio.$id.tsx` e `portfolio.$id.coin.$symbol.tsx`: labels "Bitget" → "dYdX", símbolos formatados como `BTC-USD`.
- `new.tsx`: lista de moedas — se decidirmos manter portfolios só-long ou só-short (por causa da falta de hedge), a UI precisa refletir isso.

### 7. Proxy VPS (`worker.js`)
Adicionar rota `bitget` → não, `dydx`: mas o indexer é público e sem CORS problems da nossa perspectiva (chamada é server-side de edge function). O SDK fala direto com validator via gRPC-web sobre HTTPS. **Provavelmente não precisa passar por proxy.** Se der bloqueio regional, adicionamos depois.

### 8. Secrets
Mantém `BYBIT_PROXY_URL`/`AUTH` (não usados, mas evita churn). Adicionar nada — a chave privada da wallet fica no banco (criptografada? hoje o `api_secret` do Bitget está plain no `exchange_credentials` — se você quiser, criptografo antes de salvar, mas isso é escopo extra).

## Perguntas em aberto (respondo depois se preferir)

1. **Hedge mode**: dYdX v4 não suporta long+short simultâneo no mesmo símbolo. Opções:
   - (a) Forçar `hedge_mode = false` no schema pros portfolios dYdX. Portfolios existentes com hedge viram `long-only`.
   - (b) Usar subaccounts separadas — dYdX suporta múltiplas subaccounts por endereço. Uma pra longs, outra pra shorts. Mais complexo (precisa transfer USDC entre subaccounts, gerenciar 2x posições).
   - Minha recomendação: **(a)**. Simples e cobre 90% dos casos.

2. **Símbolos**: hoje o projeto usa `BTCUSDT`, `ETHUSDT` etc. dYdX quer `BTC-USD`. Faço um mapper estático (`BTCUSDT` → `BTC-USD`) no cliente, ou muda o banco pra guardar `BTC-USD` diretamente?
   - Minha recomendação: **mapper no cliente**. Sem migração de dados.

3. **Criptografar chave privada no banco**? Hoje o `api_secret` do Bitget está em plaintext. Chave privada da wallet tem mesma criticidade (permite trade, não withdraw). Faço encrypt-at-rest com `pgcrypto` ou deixa igual ao padrão atual?

## Ordem de execução

1. Responder as 3 perguntas acima (ou eu assumo os defaults recomendados e sigo).
2. Migração DB (schema).
3. Escrever `dydx-client.ts` + adaptar `native-exec.ts` + `simfill.ts`.
4. Trocar imports em `engine-tick`/`close-coin`/`close-all`/`backfill-pnl`, deletar `bybit-client.ts`.
5. Atualizar telas `credenciais.tsx` / `portfolio.*` / `new.tsx`.
6. Você: gerar API Trading Key no dYdX testnet, cadastrar, testar 1 ciclo end-to-end.
7. Mainnet.

## Riscos

- SDK `@dydxprotocol/v4-client-js` em Deno edge function: nunca testei nesse runtime. Se bater incompatibilidade de dependência Node-only, fallback é escrever a assinatura à mão (semanas) ou rodar num backend Node dedicado (Cloudflare Worker com nodejs_compat, VPS).
- Testnet do dYdX às vezes tem pouca liquidez em pares que não são BTC/ETH/SOL. Estratégias de shitcoin não vão executar bem lá.
- dYdX cobra maker rebate / taker fee diferente de CEX (~0.05% taker mainnet). Ajustar `feeUsd` do `simfill.ts`.

## Confirma pra eu começar pelo passo 2, com os defaults (a/mapper/plaintext)?
