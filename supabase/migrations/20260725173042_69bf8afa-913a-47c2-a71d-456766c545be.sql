
-- Bloco 1/2/3 flags em config_estrategias (default OFF, retrocompatível)
ALTER TABLE public.config_estrategias
  ADD COLUMN IF NOT EXISTS trailing_tp boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS trailing_dev_pct numeric,
  ADD COLUMN IF NOT EXISTS entrada_rsi boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS rsi_long_max numeric,
  ADD COLUMN IF NOT EXISTS rsi_short_min numeric,
  ADD COLUMN IF NOT EXISTS sl_zona_pct numeric;

-- Runtime do trailing em moedas_estado
ALTER TABLE public.moedas_estado
  ADD COLUMN IF NOT EXISTS trailing_armed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS trailing_peak numeric,
  ADD COLUMN IF NOT EXISTS trailing_alvo numeric;

-- Estratégia savi1
INSERT INTO public.config_estrategias (
  estrategia, label, camadas, mult_volume, mult_desvio, desvio_pct, tp_pct, lados,
  trailing_tp, trailing_dev_pct, entrada_rsi, rsi_long_max, rsi_short_min, sl_zona_pct
) VALUES (
  'savi1', 'SAVI-1', 6, 1.4, 1.2, 1.0, 1.0, 'long+short',
  true, 0.4, true, 32, 68, 4.0
)
ON CONFLICT (estrategia) DO UPDATE SET
  label = EXCLUDED.label,
  camadas = EXCLUDED.camadas,
  mult_volume = EXCLUDED.mult_volume,
  mult_desvio = EXCLUDED.mult_desvio,
  desvio_pct = EXCLUDED.desvio_pct,
  tp_pct = EXCLUDED.tp_pct,
  lados = EXCLUDED.lados,
  trailing_tp = EXCLUDED.trailing_tp,
  trailing_dev_pct = EXCLUDED.trailing_dev_pct,
  entrada_rsi = EXCLUDED.entrada_rsi,
  rsi_long_max = EXCLUDED.rsi_long_max,
  rsi_short_min = EXCLUDED.rsi_short_min,
  sl_zona_pct = EXCLUDED.sl_zona_pct;
