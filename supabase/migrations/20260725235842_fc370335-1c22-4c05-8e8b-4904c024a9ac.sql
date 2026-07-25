
ALTER TABLE public.portfolios
  ADD COLUMN IF NOT EXISTS kill_switch_motivo text,
  ADD COLUMN IF NOT EXISTS feed_ok_streak integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_auto_resume_at timestamptz;
