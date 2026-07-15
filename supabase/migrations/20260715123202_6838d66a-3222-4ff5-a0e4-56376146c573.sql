-- 1) archived_at
ALTER TABLE public.portfolios ADD COLUMN IF NOT EXISTS archived_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_portfolios_archived_at ON public.portfolios(user_id) WHERE archived_at IS NULL;

-- 2) CHECK constraints em moedas_config
ALTER TABLE public.moedas_config
  DROP CONSTRAINT IF EXISTS moedas_config_alavancagem_range,
  ADD CONSTRAINT moedas_config_alavancagem_range CHECK (alavancagem >= 1 AND alavancagem <= 10);

ALTER TABLE public.moedas_config
  DROP CONSTRAINT IF EXISTS moedas_config_sl_usd_range,
  ADD CONSTRAINT moedas_config_sl_usd_range CHECK (sl_usd IS NULL OR (sl_usd >= 0 AND sl_usd <= 100000));

-- 3) Clamp server-side na RPC de criação
CREATE OR REPLACE FUNCTION public.criar_portfolio_completo(
  p_user_id uuid, p_nome text, p_capital numeric, p_modo text,
  p_hedge boolean, p_execucao_modo text, p_credential_id uuid,
  p_filtro_tendencia boolean, p_stop_loss_pct numeric,
  p_moedas text[], p_estrategia text,
  p_first_long numeric, p_first_short numeric, p_alavancagem numeric,
  p_dobrar_long boolean, p_dobrar_short boolean
) RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_portfolio_id uuid := gen_random_uuid();
  v_max_so int;
  v_posicao text := CASE WHEN p_hedge THEN 'long+short' ELSE 'long' END;
  v_lados text[] := CASE WHEN p_hedge THEN ARRAY['long','short'] ELSE ARRAY['long'] END;
  v_symbol text;
  v_lado text;
  v_lev numeric := LEAST(10, GREATEST(1, COALESCE(p_alavancagem, 1)));
  v_first_long numeric := GREATEST(0, COALESCE(p_first_long, 0));
  v_first_short numeric := GREATEST(0, COALESCE(p_first_short, 0));
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> p_user_id THEN
    RAISE EXCEPTION 'nao autorizado' USING ERRCODE='42501';
  END IF;

  SELECT max_so INTO v_max_so FROM config_modos WHERE modo = p_modo;
  IF v_max_so IS NULL THEN RAISE EXCEPTION 'modo % nao encontrado', p_modo; END IF;

  INSERT INTO portfolios (
    id, user_id, nome, capital_usd, modo, hedge_mode, execucao_modo, credential_id,
    filtro_tendencia_ativo, stop_loss_pct, max_so_override,
    equity_guard_cut_loss_usd, profit_guard_transfer_at_usd, perda_maxima_dia_usd
  ) VALUES (
    v_portfolio_id, p_user_id, p_nome, p_capital, p_modo, p_hedge, p_execucao_modo, p_credential_id,
    p_filtro_tendencia, p_stop_loss_pct, v_max_so,
    p_capital * 0.70, p_capital * 1.30, p_capital * 0.07
  );

  FOREACH v_symbol IN ARRAY p_moedas LOOP
    INSERT INTO moedas_config (
      portfolio_id, symbol, posicao, estrategia,
      first_order_long_usd, first_order_short_usd, alavancagem, dobrar_long, dobrar_short
    ) VALUES (
      v_portfolio_id, v_symbol, v_posicao, p_estrategia,
      v_first_long, v_first_short, v_lev, p_dobrar_long, p_dobrar_short
    );
    FOREACH v_lado IN ARRAY v_lados LOOP
      INSERT INTO moedas_estado (portfolio_id, symbol, lado_hint) VALUES (v_portfolio_id, v_symbol, v_lado);
    END LOOP;
  END LOOP;

  RETURN v_portfolio_id;
END $function$;

-- 4) Trigger que impede vincular credencial de outro user
CREATE OR REPLACE FUNCTION public.portfolios_credential_ownership_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_owner uuid;
BEGIN
  IF NEW.credential_id IS NULL THEN RETURN NEW; END IF;
  SELECT user_id INTO v_owner FROM public.exchange_credentials WHERE id = NEW.credential_id;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'credencial % nao encontrada', NEW.credential_id USING ERRCODE='42501';
  END IF;
  IF v_owner <> NEW.user_id THEN
    RAISE EXCEPTION 'credencial nao pertence ao dono do portfolio' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $function$;

DROP TRIGGER IF EXISTS trg_portfolios_credential_ownership ON public.portfolios;
CREATE TRIGGER trg_portfolios_credential_ownership
BEFORE INSERT OR UPDATE OF credential_id, user_id ON public.portfolios
FOR EACH ROW EXECUTE FUNCTION public.portfolios_credential_ownership_guard();