ALTER TABLE public.portfolios
  ADD COLUMN IF NOT EXISTS hedge_imbalance_pct numeric NOT NULL DEFAULT 40,
  ADD COLUMN IF NOT EXISTS hedge_imbalance_alerted_at timestamptz;