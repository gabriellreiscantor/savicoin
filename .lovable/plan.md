# Plano — desbloqueio do testnet HL + prevenção do silêncio

## 1. Patch já aplicado (confirmar deploy)
- `supabase/functions/_shared/bybit-client.ts`: shim `/v5/market/instruments-info` retorna `retCode:-2` quando o coin não está no universe HL (permanente), reservando `-1` para transitório.
- `supabase/functions/_shared/native-exec.ts`:
  - `getInstrumentInfo` retorna `null` em `retCode:-2` (não lança).
  - `nativeOpenCycle` chama `pauseCoin` com mensagem clara sugerindo SOLUSDT/BTCUSDT/ETHUSDT/ARBUSDT ou promoção pra mainnet.
  - `nativeAdoptOrphan`: throttle de evento (1x por moeda a cada 10 min) pra não poluir feed em caso de asset ausente.
- Redeploy `engine-tick` (já feito).

## 2. Troca XRPUSDT → SOLUSDT no portfólio testnet
Portfólio "SAVI $200 Médio 3x v2" (id `538e4ba3…`), único afetado:
- `UPDATE moedas_config SET symbol='SOLUSDT' WHERE portfolio_id=<id> AND symbol='XRPUSDT'`
- `UPDATE moedas_estado SET symbol='SOLUSDT', pausado=false, motivo_pausa=NULL, ativo=false, ciclo_origem=NULL WHERE portfolio_id=<id> AND symbol='XRPUSDT'` (zera estado herdado do ciclo fantasma).
- Log em `eventos_log`: "moeda trocada XRPUSDT→SOLUSDT (XRP ausente da HL testnet)".

## 3. Smoke test em SOLUSDT
Rodar `hl-smoke-test` (ou reaproveitar `hl-e2e-test`) contra SOLUSDT com a credencial testnet vinculada:
- Fetch `walletBalance` real (accountValue) — reportar valor bruto.
- Comparar com capital configurado ($200) e cut ($140). Se accountValue < $140, o equity guard tripa antes do 1º ciclo; nesse caso instruir novo faucet.
- `updateLeverage` + placeOrder simbólico reduce-only cancelável, pra confirmar assinatura EIP-712 no par novo.
- Reportar tudo em `eventos_log` do portfólio e no retorno da função.

## 4. Validação preventiva de universe (nunca mais silêncio de 4 dias)
Dois pontos de checagem, ambos NÃO-bloqueantes-por-throw mas exibindo aviso claro no UI:

**A. Ao vincular credencial** (`credenciais.tsx` → "vincular a portfólio"):
- Após salvar `credential_id` no portfólio, chamar nova edge `hl-universe-check` que:
  - Lista `meta.universe` do env da credencial (uma call pública, sem assinatura).
  - Cruza com `moedas_config.symbol` do portfólio.
  - Retorna `{ ok, faltantes: string[], sugestoes: string[] }`.
- UI mostra toast/dialog: "⚠️ Estes pares não existem na Hyperliquid <env>: XRPUSDT. Sugestões válidas: SOLUSDT, BTCUSDT, …". Botão "Trocar agora" abre editor da moeda.

**B. No wizard `/new`** (fluxo native mainnet/testnet):
- Após escolher credencial + moedas, antes do submit final, chamar a mesma edge.
- Se houver faltantes, bloquear submit com mensagem inline e sugestões clicáveis.

**Nova edge `hl-universe-check`**:
- Input: `{ env: "mainnet"|"testnet", symbols: string[] }`.
- Output: `{ universe: string[], faltantes: string[], sugestoes: string[] }` (sugestões = top-10 por volume).
- Cacheia universe em memória por 5min pra não martelar o info endpoint.

## 5. Ordem de execução
1. Redeploy `engine-tick` (feito).
2. Update `moedas_config` + `moedas_estado` (SOL).
3. Criar `hl-universe-check` e deploy.
4. Rodar `hl-smoke-test` SOLUSDT + fetch walletBalance; reportar.
5. Wire da validação preventiva em `credenciais.tsx` + `new.tsx`.
6. Aguardar próximo tick (~1min) e confirmar no AO VIVO que SOL abriu ou está pronta.

## Detalhes técnicos
- HL info endpoint: `POST {base}/info` body `{ type: "meta" }` retorna `{ universe: [{ name, szDecimals, maxLeverage, ... }] }`. Sufixo `USDT` do app precisa ser mapeado: HL usa nomes puros (SOL, BTC, ETH, XRP); comparação = `symbol.replace(/USDT$/, "")`.
- Reset de `ciclo_origem`: sem isso, o reconcile continuaria olhando estado "native" órfão do ciclo fantasma antigo.
- Throttle de evento no `adoptOrphan`: `internal_config` chave `orphan_evt_<portfolio>_<symbol>` com timestamp última emissão.

## Fora de escopo
- Não mexer em portfólios mainnet nem sim.
- Não alterar lógica do engine além do que o patch já cobre.
- Não trocar automaticamente pares em outros portfólios — só o testnet identificado.
