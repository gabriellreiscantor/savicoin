CREATE TABLE IF NOT EXISTS public.exchange_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label text NOT NULL,
  exchange text NOT NULL DEFAULT 'bybit',
  env text NOT NULL DEFAULT 'testnet' CHECK (env IN ('testnet', 'mainnet')),
  api_key text NOT NULL,
  api_secret text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT INSERT, UPDATE, DELETE ON public.exchange_credentials TO authenticated;
GRANT ALL ON public.exchange_credentials TO service_role;

ALTER TABLE public.exchange_credentials ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own insert"
  ON public.exchange_credentials FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "own update"
  ON public.exchange_credentials FOR UPDATE TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

CREATE POLICY "own delete"
  ON public.exchange_credentials FOR DELETE TO authenticated
  USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.list_my_credentials()
RETURNS TABLE (
  id uuid,
  label text,
  exchange text,
  env text,
  api_key_masked text,
  created_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    id, label, exchange, env,
    CASE
      WHEN length(api_key) > 4 THEN repeat('•', 6) || right(api_key, 4)
      ELSE '••••'
    END AS api_key_masked,
    created_at
  FROM public.exchange_credentials
  WHERE user_id = auth.uid()
  ORDER BY created_at DESC;
$$;
GRANT EXECUTE ON FUNCTION public.list_my_credentials() TO authenticated;

ALTER TABLE public.portfolios
  ADD COLUMN IF NOT EXISTS credential_id uuid REFERENCES public.exchange_credentials(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS execucao_modo text NOT NULL DEFAULT 'dry_run'
    CHECK (execucao_modo IN ('dry_run', 'testnet', 'mainnet')),
  ADD COLUMN IF NOT EXISTS kill_switch boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS funding_aware boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.portfolios_credential_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.credential_id IS NULL AND NEW.execucao_modo <> 'dry_run' THEN
    NEW.execucao_modo := 'dry_run';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS portfolios_credential_guard_trg ON public.portfolios;
CREATE TRIGGER portfolios_credential_guard_trg
  BEFORE INSERT OR UPDATE ON public.portfolios
  FOR EACH ROW EXECUTE FUNCTION public.portfolios_credential_guard();