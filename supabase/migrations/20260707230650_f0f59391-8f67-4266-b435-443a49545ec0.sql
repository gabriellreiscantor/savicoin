-- V4 · Integridade com dinheiro real, honestidade do simulador, consistência.

ALTER TABLE public.portfolios
  ADD COLUMN IF NOT EXISTS tick_lock_at timestamptz,
  ADD COLUMN IF NOT EXISTS taxas_acumuladas_usd numeric NOT NULL DEFAULT 0;

ALTER TABLE public.moedas_estado
  ADD COLUMN IF NOT EXISTS last_tick_at timestamptz;

CREATE OR REPLACE FUNCTION public.try_lock_portfolio(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE updated int;
BEGIN
  UPDATE public.portfolios
     SET tick_lock_at = now()
   WHERE id = p_id
     AND (tick_lock_at IS NULL OR tick_lock_at < now() - interval '2 minutes');
  GET DIAGNOSTICS updated = ROW_COUNT;
  RETURN updated > 0;
END $$;

CREATE OR REPLACE FUNCTION public.release_lock_portfolio(p_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.portfolios SET tick_lock_at = NULL WHERE id = p_id;
$$;

GRANT EXECUTE ON FUNCTION public.try_lock_portfolio(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_lock_portfolio(uuid) TO service_role;

CREATE OR REPLACE VIEW public.v_portfolio_pnl_realized AS
SELECT
  portfolio_id,
  COALESCE(SUM(pnl_usd), 0) AS pnl_realizado_usd,
  COALESCE(SUM(CASE WHEN pnl_usd < 0 THEN abs(pnl_usd) ELSE 0 END), 0) AS perdas_totais_usd,
  COUNT(*) FILTER (WHERE tipo = 'tp')   AS n_tps,
  COUNT(*) FILTER (WHERE tipo = 'stop') AS n_stops
FROM public.ordens_log
GROUP BY portfolio_id;

GRANT SELECT ON public.v_portfolio_pnl_realized TO authenticated, service_role;

COMMENT ON COLUMN public.portfolios.lucro_acumulado
  IS 'Cache atualizado no mesmo tick que insere em ordens_log. Fonte canônica: view v_portfolio_pnl_realized.pnl_realizado_usd.';

CREATE OR REPLACE FUNCTION public.portfolios_mainnet_ramp_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.execucao_modo = 'mainnet' AND OLD.execucao_modo = 'dry_run' THEN
    RAISE EXCEPTION 'promocao_direta_bloqueada: rode testnet primeiro antes de mainnet';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS portfolios_mainnet_ramp_guard_trg ON public.portfolios;
CREATE TRIGGER portfolios_mainnet_ramp_guard_trg
  BEFORE UPDATE OF execucao_modo ON public.portfolios
  FOR EACH ROW EXECUTE FUNCTION public.portfolios_mainnet_ramp_guard();

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

DO $$
BEGIN
  PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'savini-engine-tick-1m';
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

SELECT cron.schedule(
  'savini-engine-tick-1m',
  '* * * * *',
  $$
    SELECT net.http_post(
      url := 'https://irxxwkqecownqlpzxpsj.supabase.co/functions/v1/engine-tick',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlyeHh3a3FlY293bnFscHp4cHNqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM0MzExMjksImV4cCI6MjA5OTAwNzEyOX0.LQOCICK1p1efjdtrbE7ulwscz5_1pqwB0x-Xt_UwSZs'
      ),
      body := '{}'::jsonb
    );
  $$
);
