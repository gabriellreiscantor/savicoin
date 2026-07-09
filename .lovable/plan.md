# Migração Bybit → Bitget

Substituir completamente Bybit por Bitget em todas as camadas, mantendo testnet (demo trading da Bitget) e mainnet.

## Diferenças de API que forçam refactor (não é find-and-replace)

| Aspecto | Bybit V5 | Bitget V2 |
|---|---|---|
| Success flag | `retCode === 0` | `code === "00000"` |
| Assinatura | HMAC hex | HMAC base64 + passphrase |
| Hedge | `positionIdx: 0/1/2` | `holdSide: long/short` + `tradeSide: open/close` |
| Quantidade | `qty` | `size` |
| Testnet | host separado `api-testnet.bybit.com` | mesmo host + header `paptrading: 1` + `SUSDT-FUTURES` |
| Ordem | `/v5/order/create` | `/api/v2/mix/order/place-order` |
| TP/SL | 1 chamada `trading-stop` (TP+SL juntos) | 2 chamadas separadas `place-tpsl-order` (`profit_plan` / `loss_plan`) |
| Instrument info | `/v5/market/instruments-info` | `/api/v2/mix/market/contracts` |
| Klines | `/v5/market/kline` | `/api/v2/mix/market/candles` |
| Position | `/v5/position/list` | `/api/v2/mix/position/single-position` |

## Etapas

### 1. Pré-requisitos fora do código (você)
- **VPS proxy**: hoje o `worker.js` roteia só pra `api.bybit.com`. Precisa aceitar `X-Exchange-Name: bitget` e reencaminhar pra `api.bitget.com`, propagando o header `paptrading` quando presente. Te mando o patch do worker antes de subir.
- **API Bitget**: gerar key/secret/passphrase em mainnet e ativar "Demo Trading" (testnet) com key própria. Guardar pra cadastrar na tela de Credenciais depois.

### 2. Schema (migração DB)
- Renomear `exchange_credentials.exchange` valores existentes `'bybit'` → `'bitget'` (ou apagar, já que testnet-only até agora).
- Adicionar coluna `api_passphrase text` em `exchange_credentials` (Bitget exige — Bybit não usava).
- Nada muda em `portfolios` / `moedas_estado` / `ordens_log` — símbolos (`BTCUSDT`) são iguais.

### 3. Camada shared (`supabase/functions/_shared/`)
- **`bitget-client.ts`**: já existe scaffold; ajustar `BitgetCreds` (adicionar passphrase — já tem), revisar cada endpoint contra doc atual, adicionar `bitgetOk(res)` helper (`res?.code === "00000"`), adicionar `getInstrumentInfo` e `getKlines` que o `native-exec` e `simfill` precisam.
- **`native-exec.ts` (668 linhas)**: reescrever chamando `bitget-client` em vez de `bybit-client`. Pontos críticos:
  - `positionIdx` → `holdSide` + `tradeSide` (open/close)
  - `retCode` checks → `code === "00000"`
  - Adaptar `openCycle`: TP/SL vira 2 chamadas em paralelo, tratar falha parcial (TP OK, SL falhou).
  - `reconcile`: parsing de `getOpenOrders` e `getPositionList` muda (paths JSON diferentes).
  - `getInstrumentInfo`: parsing de `qtyStep`/`minOrderQty`/`minNotional` muda (Bitget usa `sizeMultiplier`, `minTradeNum`, `minTradeUSDT`).
- **`simfill.ts`**: reescrever `getKlines1m` pro endpoint Bitget (formato do array de candle é diferente — Bitget retorna `[ts, o, h, l, c, baseVol, quoteVol]`).
- **`bybit-client.ts`**: deletar.

### 4. Edge functions
- **`engine-tick`**: trocar imports `bybit-client` → `bitget-client`, `BybitCreds`/`BybitEnv` → `BitgetCreds`/`BitgetEnv`. Lógica de tick não muda — o engine é agnóstico do exchange, só as chamadas mudam.
- **`close-coin`** e **`close-all`**: mesma coisa — reescrever as chamadas de fechamento com `tradeSide: 'close'`.

### 5. Frontend
- **`credenciais.tsx`**: form ganha campo `api_passphrase` (obrigatório), remover qualquer copy "Bybit" → "Bitget", ajustar links de doc pra criar API na Bitget.
- **`portfolio.$id.tsx`** e **`portfolio.$id.coin.$symbol.tsx`**: só substituir textos "Bybit" → "Bitget" em labels/tooltips. Sem mudança de lógica.

### 6. Secrets
- Manter `BYBIT_PROXY_URL` e `BYBIT_PROXY_AUTH` como estão (são só nomes; renomear ia dar mais dor de cabeça do que ganho). Documento em comentário no client.

### 7. Validação
- Deploy edge functions.
- Cadastrar credencial testnet Bitget.
- Criar portfolio pequeno em `dry_run` — confirmar logs `[bitget] rota=proxy(...)`.
- Promover pra testnet → 1 ciclo end-to-end (open → TP/SL → close manual via `close-coin`).
- Só então mainnet.

## Ordem de execução recomendada
1. Você: patch do worker VPS + gerar API Bitget.
2. Eu: migração DB (passphrase column).
3. Eu: reescrever `bitget-client` completo + `native-exec` + `simfill`.
4. Eu: trocar imports em `engine-tick`/`close-coin`/`close-all`, deletar `bybit-client.ts`.
5. Eu: ajustar telas.
6. Você: cadastrar credencial, testar em dry_run → testnet.

Confirma o plano pra eu começar pelo passo 2 (migração DB)? E: quer que eu já monte o patch do `worker.js` da VPS pra você colar?
