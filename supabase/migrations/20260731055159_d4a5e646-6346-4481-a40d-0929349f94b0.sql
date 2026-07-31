ALTER TABLE public.moedas_estado
  ADD COLUMN IF NOT EXISTS native_retry_streak integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS native_retry_motivo text;