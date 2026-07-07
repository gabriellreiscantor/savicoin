CREATE TABLE public.coin_sets (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  symbols TEXT[] NOT NULL,
  descricao TEXT
);
GRANT SELECT ON public.coin_sets TO anon, authenticated;
GRANT ALL ON public.coin_sets TO service_role;
ALTER TABLE public.coin_sets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "coin_sets readable by everyone" ON public.coin_sets FOR SELECT USING (true);

INSERT INTO public.coin_sets (key, label, symbols, descricao) VALUES
  ('majors',        'Majors',           ARRAY['BTCUSDT','ETHUSDT'], 'BTC + ETH'),
  ('top5',          'Top 5',            ARRAY['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','XRPUSDT'], 'Top 5 por market cap'),
  ('cointech_core', 'CoinTech Core',    ARRAY['DOGEUSDT','XRPUSDT','ADAUSDT','LINKUSDT','AVAXUSDT'], 'Core da tabela CoinTech2u'),
  ('cointech_l1',   'CoinTech L1',      ARRAY['SOLUSDT','DOTUSDT','ATOMUSDT','NEARUSDT','AVAXUSDT'], 'Layer 1 alts'),
  ('cointech_defi', 'CoinTech DeFi',    ARRAY['LINKUSDT','UNIUSDT','AAVEUSDT','CRVUSDT'], 'Blue chips DeFi'),
  ('cointech_full', 'CoinTech Full 10', ARRAY['DOGEUSDT','SHIBUSDT','XRPUSDT','ADAUSDT','SOLUSDT','DOTUSDT','LINKUSDT','UNIUSDT','AVAXUSDT','ATOMUSDT'], 'Setup 10 moedas');

CREATE TABLE public.presets (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  descricao TEXT,
  capital_usd NUMERIC NOT NULL,
  modo TEXT NOT NULL REFERENCES public.config_modos(modo),
  coin_set_key TEXT NOT NULL REFERENCES public.coin_sets(key),
  base_pct_override NUMERIC,
  max_so_override INT,
  tp_pct_override NUMERIC,
  stop_loss_pct NUMERIC NOT NULL,
  equity_guard_pct NUMERIC NOT NULL,
  profit_guard_pct NUMERIC NOT NULL,
  perda_maxima_dia_pct NUMERIC NOT NULL,
  hedge_mode BOOLEAN NOT NULL DEFAULT false,
  ordem_ui INT NOT NULL DEFAULT 0
);
GRANT SELECT ON public.presets TO anon, authenticated;
GRANT ALL ON public.presets TO service_role;
ALTER TABLE public.presets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "presets readable by everyone" ON public.presets FOR SELECT USING (true);

INSERT INTO public.presets (key, label, descricao, capital_usd, modo, coin_set_key, base_pct_override, max_so_override, tp_pct_override, stop_loss_pct, equity_guard_pct, profit_guard_pct, perda_maxima_dia_pct, hedge_mode, ordem_ui) VALUES
  ('faixa1', 'Faixa 1 · Sobrevivência (~$200)', '2 moedas líquidas, base 2.5%, 4 SOs, SL 7%.',        200,  'conservador', 'majors',        2.5, 4, 0.8,  7, 70, 130, 7.5, false, 1),
  ('faixa2', 'Faixa 2 · Base (~$500)',           '5 moedas core, base 1%, 5 SOs.',                     500,  'moderado',    'cointech_core', 1.0, 5, NULL, 8, 70, 130, 7.0, false, 2),
  ('faixa3', 'Faixa 3 · Setup 10 (~$1.500)',     '10 moedas, base 0.8%, 6 SOs — proporção CoinTech.', 1500,  'moderado',    'cointech_full', 0.8, 6, NULL, 8, 70, 130, 6.0, false, 3),
  ('faixa4', 'Faixa 4 · L1 Bull ($1.500 de $3k)','Portfólio B do setup multi-conta, modo bull.',      1500,  'bull',        'cointech_l1',   NULL, NULL, NULL, 8, 70, 130, 6.0, false, 4);

ALTER TABLE public.portfolios ADD COLUMN hedge_mode BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public.portfolios ADD COLUMN base_pct_override NUMERIC;
ALTER TABLE public.portfolios ADD COLUMN max_so_override INT;
ALTER TABLE public.portfolios ADD COLUMN tp_pct_override NUMERIC;
ALTER TABLE public.portfolios ADD COLUMN preset_key TEXT REFERENCES public.presets(key);

ALTER TABLE public.moedas_estado ADD COLUMN lado_hint TEXT NOT NULL DEFAULT 'auto';
ALTER TABLE public.moedas_estado DROP CONSTRAINT moedas_estado_portfolio_id_symbol_key;
ALTER TABLE public.moedas_estado ADD CONSTRAINT moedas_estado_portfolio_symbol_lado_key UNIQUE(portfolio_id, symbol, lado_hint);