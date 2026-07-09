DELETE FROM public.exchange_credentials WHERE api_passphrase IS NULL OR length(trim(api_passphrase)) = 0;

ALTER TABLE public.exchange_credentials ADD COLUMN IF NOT EXISTS api_passphrase text;

DROP FUNCTION IF EXISTS public.list_my_credentials();

CREATE OR REPLACE FUNCTION public.list_my_credentials()
 RETURNS TABLE(id uuid, label text, exchange text, env text, api_key_masked text, has_passphrase boolean, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    id, label, exchange, env,
    CASE
      WHEN length(api_key) > 4 THEN repeat('•', 6) || right(api_key, 4)
      ELSE '••••'
    END AS api_key_masked,
    (api_passphrase IS NOT NULL AND length(trim(api_passphrase)) > 0) AS has_passphrase,
    created_at
  FROM public.exchange_credentials
  WHERE user_id = auth.uid()
  ORDER BY created_at DESC;
$function$;