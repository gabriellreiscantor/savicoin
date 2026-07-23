ALTER TABLE public.moedas_estado
  ADD COLUMN IF NOT EXISTS funding_last_at timestamptz;

COMMENT ON COLUMN public.moedas_estado.funding_last_at IS
'Último accrual de funding (userFunding da HL) por moeda. Persistente entre cold starts da edge function — substitui o Map em memória que zerava a cada boot e logava débito a cada tick.';