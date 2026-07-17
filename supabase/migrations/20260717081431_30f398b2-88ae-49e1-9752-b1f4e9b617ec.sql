-- ==== Feature flag Motor 3 (invisível até virar true) ====
INSERT INTO public.internal_config (key, value)
VALUES ('b3_enabled', 'false')
ON CONFLICT (key) DO NOTHING;

-- ==== Catálogo de instrumentos (aditivo, não mexe em cripto) ====
CREATE TABLE public.instrumentos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mercado text NOT NULL CHECK (mercado IN ('crypto','b3')),
  symbol text NOT NULL,
  nome text NOT NULL,
  tick_size numeric NOT NULL,
  valor_por_ponto numeric NOT NULL DEFAULT 1,     -- WIN=0.20 BRL/ponto, WDO=10 BRL/ponto, cripto=1
  tamanho_min_lote numeric NOT NULL DEFAULT 1,     -- B3 = 1 contrato (INTEIRO), cripto = 1 (contínuo via USD)
  lote_incremento numeric NOT NULL DEFAULT 1,      -- B3 = 1, cripto = fração livre
  margem_por_lote_estimada numeric,                -- BRL por contrato (WIN ~R$250 dayfrade)
  horario_abertura text,                           -- 'HH:MM' local
  horario_fechamento text,
  timezone text NOT NULL DEFAULT 'UTC',
  moeda text NOT NULL DEFAULT 'USD',
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(mercado, symbol)
);

GRANT SELECT ON public.instrumentos TO authenticated;
GRANT ALL ON public.instrumentos TO service_role;

ALTER TABLE public.instrumentos ENABLE ROW LEVEL SECURITY;

CREATE POLICY "instrumentos leitura autenticada"
ON public.instrumentos FOR SELECT
TO authenticated
USING (true);

-- Seed WIN e WDO com specs reais
INSERT INTO public.instrumentos
  (mercado, symbol, nome, tick_size, valor_por_ponto, tamanho_min_lote, lote_incremento,
   margem_por_lote_estimada, horario_abertura, horario_fechamento, timezone, moeda)
VALUES
  ('b3','WIN','Mini Índice Bovespa Futuro', 5,     0.20, 1, 1, 250,  '09:00','18:00','America/Sao_Paulo','BRL'),
  ('b3','WDO','Mini Dólar Futuro',          0.5,  10.00, 1, 1, 350,  '09:00','18:00','America/Sao_Paulo','BRL');

-- ==== Coluna mercado em portfolios (default crypto, retrocompatível) ====
ALTER TABLE public.portfolios
  ADD COLUMN IF NOT EXISTS mercado text NOT NULL DEFAULT 'crypto'
  CHECK (mercado IN ('crypto','b3'));