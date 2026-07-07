
-- Config estrategias (CoinTech2u parity presets)
CREATE TABLE public.config_estrategias (
  estrategia TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  camadas INT NOT NULL,
  mult_volume NUMERIC NOT NULL,
  mult_desvio NUMERIC NOT NULL,
  desvio_pct NUMERIC NOT NULL,
  tp_pct NUMERIC NOT NULL,
  lados TEXT NOT NULL
);
GRANT SELECT ON public.config_estrategias TO authenticated, anon;
GRANT ALL ON public.config_estrategias TO service_role;
ALTER TABLE public.config_estrategias ENABLE ROW LEVEL SECURITY;
CREATE POLICY "estrategias readable" ON public.config_estrategias FOR SELECT USING (true);

INSERT INTO public.config_estrategias(estrategia,label,camadas,mult_volume,mult_desvio,desvio_pct,tp_pct,lados) VALUES
 ('ai','AI',6,1.5,1.30,1.2,0.9,'long+short'),
 ('bull_ai','Bull AI',6,1.5,1.30,1.0,1.3,'long'),
 ('millionaire','Millionaire',7,2.0,1.25,1.0,1.0,'long+short'),
 ('multiplication','Multiplication',7,2.0,1.20,0.8,0.8,'long+short');

-- Per-coin config (pareamento long/short)
CREATE TABLE public.moedas_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id UUID NOT NULL REFERENCES public.portfolios(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  posicao TEXT NOT NULL DEFAULT 'long+short',
  estrategia TEXT NOT NULL DEFAULT 'ai' REFERENCES public.config_estrategias(estrategia),
  first_order_long_usd NUMERIC NOT NULL DEFAULT 4,
  first_order_short_usd NUMERIC NOT NULL DEFAULT 4,
  alavancagem NUMERIC NOT NULL DEFAULT 2,
  sl_usd NUMERIC,
  dobrar_long BOOLEAN NOT NULL DEFAULT false,
  dobrar_short BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(portfolio_id, symbol)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.moedas_config TO authenticated;
GRANT ALL ON public.moedas_config TO service_role;
ALTER TABLE public.moedas_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own moedas_config" ON public.moedas_config FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = portfolio_id AND p.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = portfolio_id AND p.user_id = auth.uid()));

ALTER PUBLICATION supabase_realtime ADD TABLE public.moedas_config;

-- Recuperação (dobrar 1a ordem) flag per side
ALTER TABLE public.moedas_estado ADD COLUMN IF NOT EXISTS recuperacao_ativa BOOLEAN NOT NULL DEFAULT false;
