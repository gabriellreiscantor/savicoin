ALTER TABLE public.moedas_estado ADD COLUMN IF NOT EXISTS ciclo_origem text;

UPDATE public.moedas_estado m
SET ciclo_origem = CASE
  WHEN p.credential_id IS NULL OR p.execucao_modo = 'dry_run' THEN 'sim'
  ELSE 'native'
END
FROM public.portfolios p
WHERE m.portfolio_id = p.id
  AND m.ciclo_ativo = true
  AND m.ciclo_origem IS NULL;