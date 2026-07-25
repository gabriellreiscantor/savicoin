
-- Novas capacidades opcionais em config_estrategias
ALTER TABLE public.config_estrategias
  ADD COLUMN IF NOT EXISTS desvio_atr_mult numeric,
  ADD COLUMN IF NOT EXISTS trailing_dev_atr_mult numeric,
  ADD COLUMN IF NOT EXISTS universo_permitido text[];

-- Cache de ATR por moeda (evita recalcular a cada tick)
ALTER TABLE public.moedas_estado
  ADD COLUMN IF NOT EXISTS atr_pct_cache numeric,
  ADD COLUMN IF NOT EXISTS atr_cached_at timestamptz;

-- Indicador de liquidez (maker/taker) por ordem
ALTER TABLE public.ordens_log
  ADD COLUMN IF NOT EXISTS liquidity text;

-- Recalibragem savi1 v2
UPDATE public.config_estrategias
   SET camadas = 6,
       mult_volume = 1.1,
       mult_desvio = 1.15,
       desvio_pct = 1.0,
       desvio_atr_mult = 0.8,
       tp_pct = 1.0,
       trailing_tp = true,
       trailing_dev_pct = NULL,
       trailing_dev_atr_mult = 1.2,
       entrada_rsi = true,
       rsi_long_max = 25,
       rsi_short_min = 75,
       sl_zona_pct = 4.0,
       lados = 'long+short',
       universo_permitido = ARRAY['BTCUSDT','ETHUSDT','SOLUSDT']
 WHERE estrategia = 'savi1';
