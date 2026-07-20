ALTER TABLE public.moedas_estado
  ADD COLUMN IF NOT EXISTS reconcile_drift_streak int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reconcile_drift_logged_at timestamptz;