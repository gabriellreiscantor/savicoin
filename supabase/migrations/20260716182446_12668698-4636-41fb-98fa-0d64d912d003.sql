-- Corrige portfólios criados via SaviSetup em que max_so_override foi herdado do modo
-- (ex.: moderado.max_so=6) sem respeitar o teto da estratégia (ai.camadas=6 → 5 SOs).
-- Trava o override no máximo permitido pela estratégia efetivamente escolhida por qualquer
-- moeda_config do portfólio. Preserva portfólios legítimos onde estratégia já comporta.
UPDATE public.portfolios p
   SET max_so_override = sub.teto
  FROM (
    SELECT mc.portfolio_id, MIN(GREATEST(1, ce.camadas) - 1) AS teto
      FROM public.moedas_config mc
      JOIN public.config_estrategias ce ON ce.estrategia = mc.estrategia
     GROUP BY mc.portfolio_id
  ) AS sub
 WHERE sub.portfolio_id = p.id
   AND p.max_so_override IS NOT NULL
   AND p.max_so_override > sub.teto;