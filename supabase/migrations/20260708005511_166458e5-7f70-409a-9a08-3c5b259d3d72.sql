
-- 1) BLOQUEIO DE SIGNUP: allowlist na tabela auth.users.
-- Apenas o único usuário existente pode "nascer"; qualquer INSERT novo é rejeitado.
CREATE OR REPLACE FUNCTION public.block_new_signups()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.id <> 'a8f4cb99-15da-41ed-865e-949bae025cd6'::uuid THEN
    RAISE EXCEPTION 'Signup disabled — this is a single-user private app.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS block_new_signups_trg ON auth.users;
CREATE TRIGGER block_new_signups_trg
  BEFORE INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.block_new_signups();

-- 2) RLS TIGHTENING: trocar roles={public} por {authenticated} onde a policy
-- depende de auth.uid(). Também restringe as tabelas de referência a auth.
DROP POLICY IF EXISTS "own portfolios" ON public.portfolios;
CREATE POLICY "own portfolios" ON public.portfolios
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "own moedas" ON public.moedas_estado;
CREATE POLICY "own moedas" ON public.moedas_estado
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = moedas_estado.portfolio_id AND p.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = moedas_estado.portfolio_id AND p.user_id = auth.uid()));

DROP POLICY IF EXISTS "own ordens" ON public.ordens_log;
CREATE POLICY "own ordens" ON public.ordens_log
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = ordens_log.portfolio_id AND p.user_id = auth.uid()));

DROP POLICY IF EXISTS "own eventos" ON public.eventos_log;
CREATE POLICY "own eventos" ON public.eventos_log
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.portfolios p WHERE p.id = eventos_log.portfolio_id AND p.user_id = auth.uid()));

-- Tabelas de referência: leitura somente para usuários autenticados
-- (app pessoal — nada precisa ser público via anon).
DROP POLICY IF EXISTS "estrategias readable" ON public.config_estrategias;
CREATE POLICY "estrategias readable" ON public.config_estrategias
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "config_modos readable by everyone" ON public.config_modos;
CREATE POLICY "config_modos readable by everyone" ON public.config_modos
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "coin_sets readable by everyone" ON public.coin_sets;
CREATE POLICY "coin_sets readable by everyone" ON public.coin_sets
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "presets readable by everyone" ON public.presets;
CREATE POLICY "presets readable by everyone" ON public.presets
  FOR SELECT TO authenticated USING (true);

-- Revogar GRANTs sobrando ao role anon nessas tabelas (defesa em profundidade).
REVOKE ALL ON public.portfolios, public.moedas_estado, public.moedas_config,
                public.ordens_log, public.eventos_log,
                public.config_estrategias, public.config_modos,
                public.coin_sets, public.presets
       FROM anon;

-- 3) VIEW v_portfolio_pnl_realized: force security_invoker para respeitar RLS
-- do usuário logado (senão herda permissões do dono da view).
ALTER VIEW public.v_portfolio_pnl_realized SET (security_invoker = on);

-- 4) COFRE INTERNO DE SEGREDOS (só service_role acessa — RLS deny-all).
CREATE TABLE IF NOT EXISTS public.internal_config (
  key   text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.internal_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.internal_config FROM anon, authenticated;
GRANT ALL ON public.internal_config TO service_role;
-- NENHUMA policy: RLS + zero policies = ninguém autenticado pode ler.

INSERT INTO public.internal_config(key, value)
VALUES ('engine_tick_secret', encode(gen_random_bytes(32), 'hex'))
ON CONFLICT (key) DO NOTHING;

-- 5) CRON: remover duplicatas e recriar único job assinado.
DO $$
DECLARE j record;
BEGIN
  FOR j IN SELECT jobid FROM cron.job WHERE jobname LIKE 'savini-engine-tick%' LOOP
    PERFORM cron.unschedule(j.jobid);
  END LOOP;
END $$;

SELECT cron.schedule(
  'savini-engine-tick',
  '* * * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://irxxwkqecownqlpzxpsj.supabase.co/functions/v1/engine-tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-engine-secret', (SELECT value FROM public.internal_config WHERE key = 'engine_tick_secret')
    ),
    body := '{}'::jsonb
  );
  $cron$
);
