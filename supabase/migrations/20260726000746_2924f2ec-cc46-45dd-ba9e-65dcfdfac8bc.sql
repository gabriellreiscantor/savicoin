
-- 1) Watchdog agora tagueia o motivo
CREATE OR REPLACE FUNCTION public.engine_watchdog_check()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_hb timestamptz;
  v_stale boolean;
  v_now timestamptz := now();
  v_age interval;
BEGIN
  SELECT (value)::timestamptz INTO v_hb FROM public.internal_config WHERE key = 'last_tick_heartbeat';
  IF v_hb IS NULL THEN RETURN; END IF;
  v_age := v_now - v_hb;
  v_stale := v_age > interval '3 minutes';
  IF NOT v_stale THEN RETURN; END IF;

  WITH tripped AS (
    UPDATE public.portfolios
       SET kill_switch = true,
           kill_switch_motivo = 'watchdog',
           watchdog_tripped_at = v_now
     WHERE ativo = true AND kill_switch = false
    RETURNING id
  )
  INSERT INTO public.eventos_log (portfolio_id, nivel, mensagem)
  SELECT id, 'error',
    '⛔ MOTOR PARADO — watchdog ativou proteção (motivo=watchdog). Última batida do engine há '
      || (EXTRACT(EPOCH FROM v_age)::int / 60)::text || 'min '
      || (EXTRACT(EPOCH FROM v_age)::int % 60)::text || 's (às '
      || to_char(v_hb AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') || ' UTC). '
      || 'kill_switch ativado, novas aberturas bloqueadas até você reativar o portfólio.'
    FROM tripped;
END $function$;

-- 2) Trigger fail-closed: nunca deixar kill_switch=true com motivo nulo
CREATE OR REPLACE FUNCTION public.portfolios_kill_switch_motivo_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.kill_switch IS TRUE AND (NEW.kill_switch_motivo IS NULL OR length(trim(NEW.kill_switch_motivo)) = 0) THEN
    NEW.kill_switch_motivo := 'manual';
  END IF;
  IF NEW.kill_switch IS FALSE THEN
    NEW.kill_switch_motivo := NULL;
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trg_portfolios_kill_switch_motivo ON public.portfolios;
CREATE TRIGGER trg_portfolios_kill_switch_motivo
BEFORE INSERT OR UPDATE OF kill_switch, kill_switch_motivo ON public.portfolios
FOR EACH ROW EXECUTE FUNCTION public.portfolios_kill_switch_motivo_guard();
