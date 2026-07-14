-- Tier 1 · Defesas do bot
-- A) Circuit breaker de mercado  →  coluna `market_circuit_paused_at` no portfolio + heartbeat global em internal_config
-- B) Trailing equity guard        →  `equity_peak_usd` (pico observado) + `trailing_dd_pct` (drawdown máx do pico, default 15%)
-- C) Watchdog do engine           →  heartbeat em internal_config + função + pg_cron
-- D) Idade máxima de posição      →  `ciclo_iniciado_em` e `stale_alerted` em moedas_estado

ALTER TABLE public.portfolios
  ADD COLUMN IF NOT EXISTS equity_peak_usd numeric,
  ADD COLUMN IF NOT EXISTS trailing_dd_pct numeric NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS market_circuit_paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS watchdog_tripped_at timestamptz;

ALTER TABLE public.moedas_estado
  ADD COLUMN IF NOT EXISTS ciclo_iniciado_em timestamptz,
  ADD COLUMN IF NOT EXISTS stale_alerted boolean NOT NULL DEFAULT false;

-- Backfill: ciclos já abertos ganham 'now' como início (melhor aproximação disponível).
UPDATE public.moedas_estado
   SET ciclo_iniciado_em = now()
 WHERE ciclo_ativo = true AND ciclo_iniciado_em IS NULL;

-- Watchdog: função plpgsql que roda a cada minuto via pg_cron.
-- Se o engine-tick não bater heartbeat em >3min, ativa kill_switch em TODOS os
-- portfólios ativos e loga o incidente. Só dispara uma vez por episódio (usa
-- watchdog_tripped_at pra evitar spam).
CREATE OR REPLACE FUNCTION public.engine_watchdog_check()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hb timestamptz;
  v_stale boolean;
  v_now timestamptz := now();
BEGIN
  SELECT (value)::timestamptz INTO v_hb
    FROM public.internal_config WHERE key = 'last_tick_heartbeat';

  -- Sem heartbeat ainda (engine nunca rodou depois do deploy) → nada a fazer.
  IF v_hb IS NULL THEN RETURN; END IF;

  v_stale := (v_now - v_hb) > interval '3 minutes';
  IF NOT v_stale THEN RETURN; END IF;

  -- Ativa kill_switch nos portfólios ativos que ainda não foram tripados neste episódio.
  WITH tripped AS (
    UPDATE public.portfolios
       SET kill_switch = true,
           watchdog_tripped_at = v_now
     WHERE ativo = true
       AND kill_switch = false
    RETURNING id
  )
  INSERT INTO public.eventos_log (portfolio_id, nivel, mensagem)
  SELECT id, 'error',
         '[WATCHDOG] Engine tick parado há >3min (último heartbeat: '||v_hb::text||'). kill_switch ATIVADO.'
    FROM tripped;
END $$;

-- pg_cron: executa o watchdog a cada minuto. Idempotente — se já existe, atualiza.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'engine-watchdog') THEN
    PERFORM cron.unschedule('engine-watchdog');
  END IF;
  PERFORM cron.schedule('engine-watchdog', '* * * * *', $cron$SELECT public.engine_watchdog_check();$cron$);
END $$;