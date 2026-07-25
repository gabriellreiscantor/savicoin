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
  SELECT (value)::timestamptz INTO v_hb
    FROM public.internal_config WHERE key = 'last_tick_heartbeat';

  -- Sem heartbeat ainda (engine nunca rodou depois do deploy) → nada a fazer.
  IF v_hb IS NULL THEN RETURN; END IF;

  v_age := v_now - v_hb;
  v_stale := v_age > interval '3 minutes';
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
  SELECT
    id,
    'error',
    '⛔ MOTOR PARADO — watchdog ativou proteção. Última batida do engine há '
      || (EXTRACT(EPOCH FROM v_age)::int / 60)::text || 'min '
      || (EXTRACT(EPOCH FROM v_age)::int % 60)::text || 's (às '
      || to_char(v_hb AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') || ' UTC). '
      || 'kill_switch ativado, novas aberturas bloqueadas até o motor voltar e você reativar o portfólio.'
    FROM tripped;
END $function$;