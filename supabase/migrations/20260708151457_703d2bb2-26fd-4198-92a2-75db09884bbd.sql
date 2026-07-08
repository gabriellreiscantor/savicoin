
ALTER TABLE public.moedas_estado
  ADD COLUMN IF NOT EXISTS reconcile_status text,
  ADD COLUMN IF NOT EXISTS reconcile_note text,
  ADD COLUMN IF NOT EXISTS reconcile_checked_at timestamptz;
