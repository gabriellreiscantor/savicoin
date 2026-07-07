
# Savini DCA Cloud — Plano de Entrega em Fases

Uso pessoal, auth email/senha, chaves Bybit em env globais. Vou entregar em 3 fases; esta mensagem cobre a Fase 1 e descreve o que vem depois.

## Fase 1 — Fundação + Dry-Run (esta entrega)

**Objetivo:** conseguir criar portfólios, ver o painel ao vivo, e ter o motor rodando 100% em simulação usando preços públicos da Bybit. Zero risco financeiro.

### Backend (Lovable Cloud / Supabase)
- Ativar Lovable Cloud + Auth email/senha.
- Migrations com todas as tabelas do spec: `portfolios`, `moedas_estado`, `ordens_log`, `eventos_log`, `config_modos`.
- Seed de `config_modos` com os 5 modos (conservador, moderado, agressivo, bull, bear).
- RLS em tudo por `user_id` (config_modos é público read-only).
- GRANTS explícitos para `authenticated` conforme padrão Lovable Cloud.

### Edge Function `engine-tick` (dry-run only nesta fase)
- Lê todos os portfólios com `ativo=true`.
- Reset diário de `perda_dia`, respeita `parado` e `pausado_ate`.
- Para cada moeda: busca preço público Bybit (`/v5/market/tickers`).
- Se ciclo ativo: calcula PnL, dispara TP/SL simulado.
- Se sem ciclo e `first_order=true`: calcula RSI 15m + ATR% via kline público, abre ordem base simulada e monta grade de safety orders.
- Safety orders com surge protection (ATR do candle atual vs 14 anteriores).
- **Tudo grava `ordens_log` com `dry_run=true`** — nenhuma chamada autenticada à Bybit.
- Agendamento via `pg_cron` + `pg_net` chamando a function a cada 1 minuto.

### Edge Functions auxiliares
- `close-all` (dry-run: fecha posições simuladas do portfólio).
- `close-coin`.
- `comando` (toggles first/next order, retomar portfólio, restart moeda pausada).

### Painel (React mobile-first, dark trading style)
- Design system: `#0d1117` bg, `#3fb950` lucro, `#f85149` perda, `#ffd33d` destaque, mono para números.
- Tela **Login/Signup** (email/senha).
- Tela **Dashboard**: cards de portfólios com lucro, perda do dia, badge modo, badge DRY RUN, status.
- Tela **Portfólio**: header com equity + botão CLOSE ALL & STOP (modal duplo) + Retomar; lista de moedas com ciclo, PnL flutuante ao vivo, contadores, toggles, botão close, estado pausada. Gráfico de linha do lucro acumulado (recharts) a partir de `ordens_log`.
- Tela **Nova Portfolio**: wizard 3 passos (nome+capital → modo+coin set → revisão com pior-caso da grade e aviso se exceder capital).
- Tela **Histórico**: tabela `ordens_log` filtrável + feed `eventos_log`.
- Realtime: subscribe em `portfolios`, `moedas_estado`, `ordens_log` para updates ao vivo.

### Segurança
- RLS por user_id em tudo.
- Toggle `dry_run → false` fica **desabilitado nesta fase** (só liberado na Fase 3).
- Nenhum secret no frontend.

## Fase 2 — Guards e refinamento
- Equity Guard e Profit Guard (ainda em dry-run, simulando equity).
- Circuit breaker de perda diária.
- Ajustes de UX após você usar em dry-run.

## Fase 3 — Modo LIVE (dinheiro real)
- Assinatura HMAC-SHA256 Bybit v5.
- Chamadas autenticadas: `/v5/order/create`, `/v5/account/wallet-balance`, `/v5/asset/transfer/inter-transfer`.
- Modal "CONFIRMO" + checklist para ativar LIVE.
- Você adiciona `BYBIT_API_KEY` / `BYBIT_API_SECRET` nos Secrets (sem permissão de saque, margem isolada, sub-conta dedicada).

## Detalhes técnicos

- **Stack:** TanStack Start (React 19, Vite 7, Tailwind v4) + Lovable Cloud (Supabase).
- **Runtime das functions:** Supabase Edge Functions (Deno) — apropriado aqui porque o `pg_cron` chama via `pg_net` e o motor precisa de HMAC + fetch externo isolado do worker do site.
- **Cron:** `select cron.schedule('engine-tick', '* * * * *', $$ select net.http_post(...) $$)`.
- **Realtime:** publication já ativa nas 4 tabelas mutáveis.
- **Stop loss default:** vou já deixar em 6% (não 8%) conforme sua observação sobre latência de 1 min.

## Riscos conhecidos que aceito nesta arquitetura
- Tick de 1 min é o mínimo do `pg_cron` — flash crash pode ter stop atrasado. Aceito por ora; motor Python numa VPS pode gravar no mesmo Supabase depois sem trocar o painel.
- RSI/ATR calculados em Deno a cada tick (leve, mas se crescer muito posso mover pra função SQL).

Confirmando este plano, começo pela Fase 1 completa.
