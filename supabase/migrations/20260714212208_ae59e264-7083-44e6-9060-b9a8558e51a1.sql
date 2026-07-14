ALTER TABLE public.portfolios
  ADD COLUMN IF NOT EXISTS profit_guard_hit_at timestamptz,
  ADD COLUMN IF NOT EXISTS lucro_protegido_usd numeric NOT NULL DEFAULT 0;