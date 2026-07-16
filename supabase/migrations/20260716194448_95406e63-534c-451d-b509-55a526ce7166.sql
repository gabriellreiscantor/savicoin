ALTER TABLE public.exchange_credentials
  ADD COLUMN IF NOT EXISTS api_key_version smallint NOT NULL DEFAULT 1;

INSERT INTO public.internal_config (key, value)
VALUES ('native_hl_enabled', 'false')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.portfolios_hyperliquid_hedge_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE v_exchange text;
BEGIN
  IF COALESCE(NEW.hedge_mode, false) = false OR NEW.credential_id IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT exchange INTO v_exchange
    FROM public.exchange_credentials
   WHERE id = NEW.credential_id;
  IF v_exchange = 'hyperliquid' THEN
    RAISE EXCEPTION 'hedge_mode indisponivel na hyperliquid (one-way only)'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_portfolios_hyperliquid_hedge_guard ON public.portfolios;
CREATE TRIGGER trg_portfolios_hyperliquid_hedge_guard
BEFORE INSERT OR UPDATE ON public.portfolios
FOR EACH ROW EXECUTE FUNCTION public.portfolios_hyperliquid_hedge_guard();