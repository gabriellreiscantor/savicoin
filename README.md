# Savini DCA Cloud

MEGA-PROMPT LOVABLE — SAVINI DCA CLOUD

Cole o bloco abaixo no Lovable (conecte o Supabase antes).

Depois siga as instruções pós-geração no final deste arquivo.

Crie um aplicativo web chamado Savini DCA Cloud — um painel de controle e motor de trading DCA automatizado para futuros de cripto na Bybit, usando Supabase como backend completo (banco + Edge Functions + pg_cron + Vault para segredos).

VISÃO GERAL DA ARQUITETURA

Motor = Edge Function engine-tick agendada via pg_cron a cada 1 minuto. Ela processa todos os portfólios ativos: lê estado no banco, busca preços na Bybit, decide take profit / stop loss / safety orders, executa ordens e grava tudo.

Painel = frontend React mobile-first, dark mode, para monitorar e controlar.

Segurança = API keys da exchange guardadas em Supabase Vault/secrets, NUNCA no frontend. Autenticação Supabase Auth (email/senha), RLS em todas as tabelas.

BANCO DE DADOS (Postgres)

portfolios: id, user_id, nome, exchange (default 'bybit'), capital_usd, modo (conservador|moderado|agressivo|bull|bear), dry_run (boolean, default TRUE), ativo (boolean), parado (boolean, default false), equity_guard_cut_loss_usd, profit_guard_transfer_at_usd, stop_loss_pct (default 8), perda_maxima_dia_usd, perda_dia (default 0), dia_atual (date), pausado_ate (timestamptz), lucro_acumulado (default 0), created_at.

moedas_estado: id, portfolio_id, symbol (ex: 'BTCUSDT'), first_order (bool default true), next_order (bool default true), pausada (bool default false), erro (text), ciclo_ativo (bool), lado (long|short), preco_medio numeric, qtd_total numeric, so_usadas int, grade jsonb (níveis de safety order), lucro_moeda numeric default 0, ciclos int default 0, stops int default 0.

ordens_log: id, portfolio_id, symbol, tipo (base|safety|tp|stop|close_manual), lado, qtd, preco, pnl_usd, dry_run bool, created_at.

eventos_log: id, portfolio_id, nivel (info|warn|error), mensagem, created_at.

config_modos (seed com estes valores exatos):

modo base_pct max_so desvio_pct mult_desvio mult_volume tp_pct permitir_short apenas_short conservador 0.8 5 1.5 1.35 1.4 0.6 false false moderado 1.2 6 1.2 1.30 1.5 0.9 false false agressivo 1.8 7 1.0 1.25 1.6 1.2 true false bull 1.5 6 1.0 1.30 1.5 1.3 false false bear 1.2 6 1.2 1.30 1.5 1.0 true true

RLS: cada usuário só vê/edita os próprios portfolios e dados relacionados.

EDGE FUNCTION: engine-tick (o coração)

Agendada via pg_cron a cada 1 minuto (use cron.schedule chamando a função via pg_net).

Pseudo-lógica para CADA portfólio com ativo=true:

Reset diário: se dia_atual != hoje, zera perda_dia.

Kill switches: se parado=true, ou pausado_ate > now(), pula abertura de ciclos novos (mas SEMPRE gerencia ciclos abertos).

Para cada moeda do portfólio: a. Buscar preço atual: GET https://api.bybit.com/v5/market/tickers?category=linear&symbol={symbol} (público, sem auth). b. Se ciclo ativo: calcular pnl_pct = (preco-preco_medio)/preco_medio*100 (invertido para short).

pnl >= tp_pct do modo → fechar posição (ordem market reduce-only), somar lucro em lucro_acumulado e lucro_moeda, incrementar ciclos, resetar estado da moeda, log tipo 'tp'.

pnl <= -stop_loss_pct → fechar posição, subtrair perda, incrementar stops, somar em perda_dia. Se perda_dia >= perda_maxima_dia_usd → pausado_ate = now() + 24h, log warn 'circuit breaker'.

Se next_order=true e existe próximo nível na grade e o preço cruzou o gatilho:

SURGE PROTECTION: buscar kline 5m (GET /v5/market/kline?category=linear&symbol=X&interval=5&limit=15), calcular ATR dos 14 candles anteriores; se (high-low) do candle atual > 2.5 × ATR, NÃO executar a camada, log warn 'surge protection'.

Senão: executar ordem market do valor do nível, recalcular preco_medio ponderado, incrementar so_usadas. c. Se sem ciclo e first_order=true e pausada=false e portfólio liberado:

Calcular RSI 14 no timeframe 15m via kline público. Se RSI > 70 e modo não permite short, aguardar. Modo bear → sempre short.

Volatilidade: se ATR% 15m > 1.5%, não abrir.

Abrir ordem base: valor = capital_usd × base_pct/100. Montar grade de safety orders: nível i tem gatilho acumulando desvio_pct × mult_desvio^(i-1) e valor base × mult_volume^i. Salvar grade no jsonb.

Equity Guard (1x por tick): se dry_run=false, buscar equity via GET /v5/account/wallet-balance (autenticado). Se equity <= equity_guard_cut_loss_usd → executar CLOSE ALL (fechar todas as posições reduce-only), parado=true, log error.

Profit Guard: se equity >= profit_guard_transfer_at_usd → transferir (equity - capital_usd) do CONTRACT para o FUND wallet via POST /v5/asset/transfer/inter-transfer, log 'profit guard'.

MODO DRY_RUN (obrigatório e default): quando dry_run=true, NUNCA chamar endpoints autenticados de ordem — simular execução usando o preço público atual e gravar ordens_log com dry_run=true. Toda a lógica roda igual.

Assinatura Bybit v5 (para dry_run=false): headers X-BAPI-API-KEY, X-BAPI-TIMESTAMP, X-BAPI-RECV-WINDOW=5000, X-BAPI-SIGN = HMAC-SHA256(timestamp + apiKey + recvWindow + queryString/body, apiSecret). Keys lidas de Deno.env (Supabase secrets): BYBIT_API_KEY, BYBIT_API_SECRET. Ordens: POST /v5/order/create com category=linear, orderType=Market, e reduceOnly=true nos fechamentos. Tratar erros da API gravando em eventos_log e marcando a moeda como pausada=true com o erro.

EDGE FUNCTIONS AUXILIARES (chamadas pelo painel)

close-all (portfolio_id): fecha todas as posições do portfólio, parado=true.

close-coin (portfolio_id, symbol): fecha a posição da moeda, first_order=false.

comando (toggle first_order/next_order, restart moeda pausada, retomar portfólio: parado=false e reativa first_order de todas).

FRONTEND (mobile-first, dark, estética trading — fundo #0d1117, verde #3fb950 para lucro, vermelho #f85149 para perda, amarelo #ffd33d para destaques)

Tela Dashboard: cards de cada portfólio com lucro acumulado (grande, colorido), perda do dia, badge do modo, badge DRY RUN ou LIVE, status (operando/pausado/parado).

Tela Portfólio:

Header com lucro, equity, botão vermelho grande CLOSE ALL & STOP (com modal de confirmação dupla) e botão Retomar.

Lista de moedas: cada card mostra símbolo, ciclo ativo (lado, preço médio, SO usadas em formato 3/6, PnL flutuante ao vivo), lucro da moeda, contadores de TPs e stops, toggles First Order e Next Order, botão Close & Stop, e se pausada: label laranja [Paused] com o erro e botão Start/Restart.

Gráfico de linha do lucro acumulado ao longo do tempo (a partir de ordens_log).

Tela Nova Portfolio (Quick Setup): wizard em 3 passos — 1) nome + capital, 2) escolher modo (cards explicando cada um) + coin set (majors: BTCUSDT,ETHUSDT | top5: +SOLUSDT,BNBUSDT,XRPUSDT | custom), 3) revisão mostrando o ORÇAMENTO DE PIOR CASO calculado (soma da grade × nº de moedas) com aviso vermelho se exceder o capital. Guards configuráveis com defaults: cut loss = 70% do capital, profit transfer = 130% do capital.

Tela Histórico: tabela de ordens_log com filtros, e feed de eventos_log.

Regra de UX crítica: mudar dry_run para false exige modal digitando "CONFIRMO" e mostra checklist (API key sem permissão de saque, margem isolada, capital que pode perder).

Comece com todo o schema, RLS, seed dos modos, as Edge Functions completas com a assinatura HMAC da Bybit, o agendamento pg_cron e o painel.

INSTRUÇÕES PÓS-GERAÇÃO (fora do Lovable)

Secrets: no painel do Supabase → Edge Functions → Secrets, adicione BYBIT_API_KEY e BYBIT_API_SECRET (key criada na Bybit SEM permissão de saque, margem isolada, de preferência numa sub-conta dedicada).

pg_cron: confirme no SQL editor que o job existe: select * from cron.job; — deve haver um job de 1 em 1 minuto chamando a engine-tick. Se o Lovable não criou, peça: "crie o agendamento pg_cron com pg_net chamando a edge function engine-tick a cada minuto".

Rode em DRY RUN por 48h no mínimo. Como o tick é de 1 minuto (limitação do pg_cron), configure stop_loss_pct mais apertado que na versão VPS: sugiro 6% em vez de 8%, para compensar a latência.

Valide contra a exchange: compare ordens_log com o que aparece na Bybit testnet/real antes de confiar.

Limitação honesta desta versão: em flash crash, o stop pode executar até 1 minuto atrasado. Se um dia quiser reação em segundos, o motor Python (bot_v2.py) roda numa VPS e pode gravar no MESMO Supabase — o painel continua funcionando sem mudar nada.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://savicoin.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/af847c0e-9269-418f-b983-80789be911b7).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
