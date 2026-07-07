
-- ==== config_modos (public read-only) ====
CREATE TABLE public.config_modos (
  modo TEXT PRIMARY KEY,
  base_pct NUMERIC NOT NULL,
  max_so INT NOT NULL,
  desvio_pct NUMERIC NOT NULL,
  mult_desvio NUMERIC NOT NULL,
  mult_volume NUMERIC NOT NULL,
  tp_pct NUMERIC NOT NULL,
  permitir_short BOOLEAN NOT NULL DEFAULT false,
  apenas_short BOOLEAN NOT NULL DEFAULT false
);
GRANT SELECT ON public.config_modos TO anon, authenticated;
GRANT ALL ON public.config_modos TO service_role;
ALTER TABLE public.config_modos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "config_modos readable by everyone" ON public.config_modos FOR SELECT USING (true);

INSERT INTO public.config_modos (modo, base_pct, max_so, desvio_pct, mult_desvio, mult_volume, tp_pct, permitir_short, apenas_short) VALUES
  ('conservador', 0.8, 5, 1.5, 1.35, 1.4, 0.6, false, false),
  ('moderado',    1.2, 6, 1.2, 1.30, 1.5, 0.9, false, false),
  ('agressivo',   1.8, 7, 1.0, 1.25, 1.6, 1.2, true,  false),
  ('bull',        1.5, 6, 1.0, 1.30, 1.5, 1.3, false, false),
  ('bear',        1.2, 6, 1.2, 1.30, 1.5, 1.0, true,  true);

-- ==== portfolios ====
CREATE TABLE public.portfolios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  exchange TEXT NOT NULL DEFAULT 'bybit',
  capital_usd NUMERIC NOT NULL,
  modo TEXT NOT NULL REFERENCES public.config_modos(modo),
  dry_run BOOLEAN NOT NULL DEFAULT true,
  ativo BOOLEAN NOT NULL DEFAULT true,
  parado BOOLEAN NOT NULL DEFAULT false,
  equity_guard_cut_loss_usd NUMERIC,
  profit_guard_transfer_at_usd NUMERIC,
  stop_loss_pct NUMERIC NOT NULL DEFAULT 6,
  perda_maxima_dia_usd NUMERIC,
  perda_dia NUMERIC NOT NULL DEFAULT 0,
  dia_atual DATE NOT NULL DEFAULT CURRENT_DATE,
  pausado_ate TIMESTAMPTZ,
  lucro_acumulado NUMERIC NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.portfolios TO authenticated;
GRANT ALL ON public.portfolios TO service_role;
ALTER TABLE public.portfolios ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own portfolios" ON public.portfolios FOR ALL
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- ==== moedas_estado ====
CREATE TABLE public.moedas_estado (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id UUID NOT NULL REFERENCES public.portfolios(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  first_order BOOLEAN NOT NULL DEFAULT true,
  next_order BOOLEAN NOT NULL DEFAULT true,
  pausada BOOLEAN NOT NULL DEFAULT false,
  erro TEXT,
  ciclo_ativo BOOLEAN NOT NULL DEFAULT false,
  lado TEXT,
  preco_medio NUMERIC,
  qtd_total NUMERIC,
  so_usadas INT NOT NULL DEFAULT 0,
  grade JSONB,
  lucro_moeda NUMERIC NOT NULL DEFAULT 0,
  ciclos INT NOT NULL DEFAULT 0,
  stops INT NOT NULL DEFAULT 0,
  UNIQUE(portfolio_id, symbol)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.moedas_estado TO authenticated;
GRANT ALL ON public.moedas_estado TO service_role;
ALTER TABLE public.moedas_estado ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own moedas" ON public.moedas_estado FOR ALL
  USING (EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = portfolio_id AND p.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = portfolio_id AND p.user_id = auth.uid()));

-- ==== ordens_log ====
CREATE TABLE public.ordens_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id UUID NOT NULL REFERENCES public.portfolios(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  tipo TEXT NOT NULL,
  lado TEXT,
  qtd NUMERIC,
  preco NUMERIC,
  pnl_usd NUMERIC,
  dry_run BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ordens_log_portfolio_created_idx ON public.ordens_log(portfolio_id, created_at DESC);
GRANT SELECT, INSERT ON public.ordens_log TO authenticated;
GRANT ALL ON public.ordens_log TO service_role;
ALTER TABLE public.ordens_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own ordens" ON public.ordens_log FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = portfolio_id AND p.user_id = auth.uid()));

-- ==== eventos_log ====
CREATE TABLE public.eventos_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id UUID NOT NULL REFERENCES public.portfolios(id) ON DELETE CASCADE,
  nivel TEXT NOT NULL,
  mensagem TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX eventos_log_portfolio_created_idx ON public.eventos_log(portfolio_id, created_at DESC);
GRANT SELECT ON public.eventos_log TO authenticated;
GRANT ALL ON public.eventos_log TO service_role;
ALTER TABLE public.eventos_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own eventos" ON public.eventos_log FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = portfolio_id AND p.user_id = auth.uid()));

-- ==== realtime ====
ALTER PUBLICATION supabase_realtime ADD TABLE public.portfolios;
ALTER PUBLICATION supabase_realtime ADD TABLE public.moedas_estado;
ALTER PUBLICATION supabase_realtime ADD TABLE public.ordens_log;
ALTER PUBLICATION supabase_realtime ADD TABLE public.eventos_log;
