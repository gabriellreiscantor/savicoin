
-- block_new_signups roda só como trigger; revoga execução direta.
REVOKE ALL ON FUNCTION public.block_new_signups() FROM PUBLIC, anon, authenticated;

-- list_my_credentials mantém execução para authenticated (usado pela UI para
-- listar suas próprias credenciais mascaradas). Nada a mudar.

-- Documenta intenção do cofre interno: RLS enabled + nenhuma policy = deny-all
-- para anon/authenticated. Apenas service_role (edge functions) acessa.
COMMENT ON TABLE public.internal_config IS
  'Cofre interno de segredos (engine_tick_secret, etc). RLS deny-all: só service_role via edge functions.';
