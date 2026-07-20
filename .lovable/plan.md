
# Causa raiz — o portfólio testnet está tentando operar XRP em uma Hyperliquid testnet que **não lista XRP**

Confirmado por múltiplas fontes na investigação de hoje:

1. **Estado do portfólio (banco):** `538e4ba3…` está `ativo=true`, `kill_switch=false`, sem watchdog trip, sem tick_lock preso. As duas linhas de `moedas_estado` (XRPUSDT long e short) estão `ciclo_ativo=false`, `pausada=false`, sem `erro`. `last_tick_at` bate agora — ou seja, **o engine está tickando o portfólio a cada ~1 min**.

2. **eventos_log (últimos 4 dias):** só existe UMA mensagem se repetindo:
   `XRPUSDT[short]: abertura evitada · preço acima da SMA168 (tendência de alta)`. Não há sequer um evento do lado LONG — nem "abertura bloqueada", nem "adiada", nem "pausada", nada.

3. **Logs da edge function `engine-tick`** (nas últimas horas, um por tick):
   `[native] instruments-info transient fail XRPUSDT: instruments-info testnet XRPUSDT retCode=-1 hyperliquid: instruments-info XRP não encontrado`

4. **Comparação com "200 ousado" (sim, mesmo XRP):** o sim tem SHORT ativo desde 17/07 (aberto ANTES da tendência virar). One-way guard trava novos LONG e SMA168 trava novos SHORT — por isso o sim também não abre nada NOVO, ele só está segurando a posição antiga. O testnet nunca teve chance de abrir ANTES da tendência virar porque foi vinculado depois.

## O caminho de execução, minuto a minuto

Para o testnet, cada tick:
- LONG: passa SMA168 (uptrend) → chega em `nativeOpenCycle` → chama `getInstrumentInfo("testnet", "XRPUSDT")` → shim consulta `POST /info {type:"meta"}` na HL testnet, XRP não está no `universe` → devolve `retCode=-1` → `getInstrumentInfo` **lança exceção** → `nativeOpenCycle` cai no `catch` da linha 298-303 de `native-exec.ts` e **retorna silenciosamente** (só `console.warn`, **não** grava em `eventos_log`).
- SHORT: barrado antes disso pelo filtro SMA168 (aí sim, com evento).

Além do `nativeOpenCycle`, o `nativeAdoptOrphan` roda em TODO tick (linha 618-623 do engine) e também dispara `getInstrumentInfo` — daí os logs de "instruments-info transient fail" a cada minuto no worker.

**Diagnóstico:** o comentário do código trata "retCode != 0" como falha transitória de rede (proxy/timeout). Mas a HL retornar 200 OK com `universe` sem XRP não é transitório — é a testnet dela que não lista o par. Isso vira um loop silencioso.

**Ordens de 17/07 no testnet foram simuladas** (`dry_run=true` na `ordens_log`): confirma que o vínculo native só passou a valer depois desse dia e desde então nunca houve ordem real.

## O que fazer

### 1. Corrigir a visibilidade (patch de código, `native-exec.ts` + `bybit-client.ts`)

- **Distinguir "asset ausente do universe" de "erro de rede":** no shim (`bybit-client.ts`, ramo `/v5/market/instruments-info`), quando `getAssetInfo` devolve null, retornar `retCode=-2` com `retMsg` humano ("XRP não listado na Hyperliquid <env>"). Deixar `retCode=-1` reservado para falhas transitórias reais.
- **Em `getInstrumentInfo` (`native-exec.ts` L221-244):** tratar `retCode=-2` como retorno `null` (não jogar), preservando o fluxo já existente que chama `pauseCoin(...)` na linha 304-307 com mensagem clara para o usuário.
- **Em `nativeAdoptOrphan`:** trocar o `console.warn` silencioso por um `eventos_log` no primeiro tick após vínculo/troca de credencial, com throttle (grava só 1× por par symbol+env por hora) — assim o usuário vê a causa raiz sem inundar o feed.

Resultado esperado depois do patch: o par XRPUSDT no portfólio testnet vai pausar com a mensagem "XRP não listado na Hyperliquid testnet — troque o par ou promova para mainnet". O usuário vê isso no feed em vez de silêncio.

### 2. Recomendação prática ao usuário (não é código, é decisão)

O faucet e o depósito **não são o problema** — sem asset no universe, mesmo com $10k de USDC testnet a ordem nunca sai. As opções são:

- **Trocar o par** para algo que a HL testnet lista. Assets que a HL testnet costuma expor: BTC, ETH, SOL, ARB, ATOM, AVAX. Sugiro **SOL** — mesmo perfil de volatilidade do teste anterior, mínimo de $10 fácil de cumprir com capital $200.
- **Confirmar antes** rodando o smoke test da HL (edge `hl-smoke-test`) contra o símbolo escolhido para validar que o setLeverage assina e que o par existe no universe.
- **Promover para mainnet** (onde XRP existe) — mas isso quebra o portão de "rode testnet primeiro" e não é a intenção agora.

### 3. Cleanup do zumbi

Depois do patch, marcar o portfólio SAVI $200 Médio 3x v2 como `pausado_ate = now()+1h` até o usuário decidir trocar o par — evita a nuvem de logs de fundo enquanto ele resolve.

## Detalhes técnicos

- **Arquivos afetados:** `supabase/functions/_shared/bybit-client.ts` (ramo `instruments-info` do shim), `supabase/functions/_shared/native-exec.ts` (`getInstrumentInfo`, `nativeAdoptOrphan`, `nativeOpenCycle`).
- **Contrato do shim atual:** o shim mapeia `XRPUSDT → XRP` via `toHl()`. A meta é cacheada por 1h em `_metaCache`. Quando um asset não aparece no universe, o cache "falso positivo" não é o problema — o universe da HL testnet simplesmente não tem o par.
- **Fail-mode antes vs. depois:** antes silencioso a cada tick; depois pausa a moeda com `eventos_log` e sugestão de par válido, sem afetar outras moedas do portfólio.
- **Wallet balance / equity guard:** irrelevante neste caso — o guard nem chega a rodar porque `nativeEquityGuard` só dispara com posições abertas. Sem qty aberta, `walletBalance` não é chamado. Mesmo assim, quando o par certo for escolhido, o cut de $140 do config assume que o faucet creditou pelo menos ~$200; se o faucet dá menos, o guard pode disparar de cara. Nada para fazer no código — só orientar o usuário a ver `walletBalance` no smoke test antes de subir capital de config.

## Se você aprovar

Eu implemento os três itens do patch (shim retCode dedicado, `getInstrumentInfo` retornando null, `nativeAdoptOrphan` gravando evento com throttle) e mando um comando pra pausar o portfólio até você escolher o novo par. Pergunta rápida antes: **quer que eu já sugira trocar XRPUSDT → SOLUSDT no portfólio testnet no mesmo commit, ou prefere decidir depois de ver o feed com a mensagem clara?**
