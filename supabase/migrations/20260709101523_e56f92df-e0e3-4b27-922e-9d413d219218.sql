-- 1) Passphrase opcional (Bybit não usa, Bitget exige)
ALTER TABLE public.exchange_credentials
  ADD COLUMN IF NOT EXISTS api_passphrase text;

-- 2) Aceitar 'bitget' no campo exchange, mantendo 'bybit'
DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT conname INTO v_conname
  FROM pg_constraint
  WHERE conrelid = 'public.exchange_credentials'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%exchange%';
  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.exchange_credentials DROP CONSTRAINT %I', v_conname);
  END IF;
END $$;

ALTER TABLE public.exchange_credentials
  ADD CONSTRAINT exchange_credentials_exchange_check
  CHECK (exchange IN ('bybit', 'bitget'));

-- 3) Regra de integridade: se exchange = bitget, passphrase obrigatória
ALTER TABLE public.exchange_credentials
  DROP CONSTRAINT IF EXISTS exchange_credentials_passphrase_required;
ALTER TABLE public.exchange_credentials
  ADD CONSTRAINT exchange_credentials_passphrase_required
  CHECK (exchange <> 'bitget' OR (api_passphrase IS NOT NULL AND length(api_passphrase) > 0));