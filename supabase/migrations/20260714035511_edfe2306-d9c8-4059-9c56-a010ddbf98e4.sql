
-- Migração dYdX → Hyperliquid
-- Sem registros no banco (verificado): safe pra dropar tudo.

-- 1. Drop old CHECK constraint e recria só com hyperliquid
ALTER TABLE public.exchange_credentials
  DROP CONSTRAINT IF EXISTS exchange_credentials_exchange_check;

ALTER TABLE public.exchange_credentials
  ADD CONSTRAINT exchange_credentials_exchange_check
  CHECK (exchange = 'hyperliquid');

-- 2. Rename dydx_address → wallet_address (endereço EVM 0x... na Hyperliquid)
ALTER TABLE public.exchange_credentials
  RENAME COLUMN dydx_address TO wallet_address;

-- 3. Recria a RPC list_my_credentials com wallet_address_masked
DROP FUNCTION IF EXISTS public.list_my_credentials();

CREATE OR REPLACE FUNCTION public.list_my_credentials()
 RETURNS TABLE(
   id uuid, label text, exchange text, env text,
   api_key_masked text, wallet_address_masked text,
   has_passphrase boolean, created_at timestamp with time zone
 )
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    id, label, exchange, env,
    CASE WHEN length(api_key) > 8 THEN '0x' || repeat('•', 4) || right(api_key, 6) ELSE '••••' END,
    CASE WHEN wallet_address IS NULL THEN NULL ELSE left(wallet_address, 6) || '...' || right(wallet_address, 4) END,
    (api_passphrase IS NOT NULL AND length(trim(api_passphrase)) > 0),
    created_at
  FROM public.exchange_credentials
  WHERE user_id = auth.uid()
  ORDER BY created_at DESC;
$function$;
