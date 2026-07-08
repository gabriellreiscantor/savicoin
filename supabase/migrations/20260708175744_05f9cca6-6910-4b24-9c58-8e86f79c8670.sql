
CREATE OR REPLACE FUNCTION public.criar_portfolio_completo(
  p_user_id uuid,
  p_nome text,
  p_capital numeric,
  p_modo text,
  p_hedge boolean,
  p_execucao_modo text,
  p_credential_id uuid,
  p_filtro_tendencia boolean,
  p_stop_loss_pct numeric,
  p_moedas text[],
  p_estrategia text,
  p_first_long numeric,
  p_first_short numeric,
  p_alavancagem numeric,
  p_dobrar_long boolean,
  p_dobrar_short boolean
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_portfolio_id uuid := gen_random_uuid();
  v_max_so int;
  v_posicao text := CASE WHEN p_hedge THEN 'long+short' ELSE 'long' END;
  v_lados text[] := CASE WHEN p_hedge THEN ARRAY['long','short'] ELSE ARRAY['long'] END;
  v_symbol text;
  v_lado text;
BEGIN
  -- max_so_override do modo (mesmo caminho do wizard)
  SELECT max_so INTO v_max_so FROM config_modos WHERE modo = p_modo;
  IF v_max_so IS NULL THEN RAISE EXCEPTION 'modo % nao encontrado', p_modo; END IF;

  -- 1) portfolio + guards (cut=70%, meta=130%, perda_dia=7%)
  INSERT INTO portfolios (
    id, user_id, nome, capital_usd, modo, hedge_mode, execucao_modo, credential_id,
    filtro_tendencia_ativo, stop_loss_pct, max_so_override,
    equity_guard_cut_loss_usd, profit_guard_transfer_at_usd, perda_maxima_dia_usd
  ) VALUES (
    v_portfolio_id, p_user_id, p_nome, p_capital, p_modo, p_hedge, p_execucao_modo, p_credential_id,
    p_filtro_tendencia, p_stop_loss_pct, v_max_so,
    p_capital * 0.70, p_capital * 1.30, p_capital * 0.07
  );

  -- 2) moedas_config + 3) moedas_estado (1 linha por lado)
  FOREACH v_symbol IN ARRAY p_moedas LOOP
    INSERT INTO moedas_config (
      portfolio_id, symbol, posicao, estrategia,
      first_order_long_usd, first_order_short_usd, alavancagem, dobrar_long, dobrar_short
    ) VALUES (
      v_portfolio_id, v_symbol, v_posicao, p_estrategia,
      p_first_long, p_first_short, p_alavancagem, p_dobrar_long, p_dobrar_short
    );
    FOREACH v_lado IN ARRAY v_lados LOOP
      INSERT INTO moedas_estado (portfolio_id, symbol, lado_hint) VALUES (v_portfolio_id, v_symbol, v_lado);
    END LOOP;
  END LOOP;

  RETURN v_portfolio_id;
END $$;

GRANT EXECUTE ON FUNCTION public.criar_portfolio_completo(uuid,text,numeric,text,boolean,text,uuid,boolean,numeric,text[],text,numeric,numeric,numeric,boolean,boolean) TO authenticated, service_role;
