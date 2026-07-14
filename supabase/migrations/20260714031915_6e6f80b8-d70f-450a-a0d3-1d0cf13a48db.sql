ALTER TABLE public.exchange_credentials
  ADD COLUMN IF NOT EXISTS dydx_address text,
  ALTER COLUMN api_secret DROP NOT NULL;

UPDATE public.portfolios SET credential_id = NULL WHERE credential_id IN (SELECT id FROM public.exchange_credentials WHERE exchange IN ('bitget','bybit'));
DELETE FROM public.exchange_credentials WHERE exchange IN ('bitget','bybit');

DROP FUNCTION IF EXISTS public.list_my_credentials();
CREATE FUNCTION public.list_my_credentials()
RETURNS TABLE(id uuid, label text, exchange text, env text, api_key_masked text, dydx_address_masked text, has_passphrase boolean, created_at timestamp with time zone)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT
    id, label, exchange, env,
    CASE WHEN length(api_key) > 8 THEN '0x' || repeat('•', 4) || right(api_key, 6) ELSE '••••' END,
    CASE WHEN dydx_address IS NULL THEN NULL ELSE left(dydx_address, 8) || '...' || right(dydx_address, 4) END,
    (api_passphrase IS NOT NULL AND length(trim(api_passphrase)) > 0),
    created_at
  FROM public.exchange_credentials
  WHERE user_id = auth.uid()
  ORDER BY created_at DESC;
$$;