-- Fix linter: view runs with querying user's rights, not creator's.
ALTER VIEW public.v_portfolio_pnl_realized SET (security_invoker = true);

-- Fix linter: revoke default PUBLIC execute on security-definer helpers.
REVOKE EXECUTE ON FUNCTION public.try_lock_portfolio(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.release_lock_portfolio(uuid) FROM PUBLIC, anon, authenticated;

-- Fix linter: pin search_path on the ramp guard trigger too.
CREATE OR REPLACE FUNCTION public.portfolios_mainnet_ramp_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.execucao_modo = 'mainnet' AND OLD.execucao_modo = 'dry_run' THEN
    RAISE EXCEPTION 'promocao_direta_bloqueada: rode testnet primeiro antes de mainnet';
  END IF;
  RETURN NEW;
END $$;

-- Fix linter: pin search_path on existing portfolios_credential_guard from Fase 2A.
CREATE OR REPLACE FUNCTION public.portfolios_credential_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.credential_id IS NULL AND NEW.execucao_modo <> 'dry_run' THEN
    NEW.execucao_modo := 'dry_run';
  END IF;
  RETURN NEW;
END $$;
