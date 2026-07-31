-- 1) Flag de laboratório
ALTER TABLE public.portfolios ADD COLUMN IF NOT EXISTS is_lab boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS portfolios_is_lab_idx ON public.portfolios (is_lab);

-- 2) FAIL-CLOSED: portfólio LAB é SEMPRE simulação local, mesmo com credencial anexada.
CREATE OR REPLACE FUNCTION public.portfolios_lab_dry_run_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  IF COALESCE(NEW.is_lab, false) THEN
    NEW.execucao_modo := 'dry_run';
    NEW.dry_run := true;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS portfolios_lab_dry_run_guard_trg ON public.portfolios;
CREATE TRIGGER portfolios_lab_dry_run_guard_trg
  BEFORE INSERT OR UPDATE ON public.portfolios
  FOR EACH ROW EXECUTE FUNCTION public.portfolios_lab_dry_run_guard();

-- 3) Alavancagem: CHECK estático vira trigger condicionado ao is_lab.
--    CHECK não consegue consultar outra tabela e não reavalia quando is_lab muda.
ALTER TABLE public.moedas_config
  DROP CONSTRAINT IF EXISTS moedas_config_alavancagem_range;

CREATE OR REPLACE FUNCTION public.moedas_config_alavancagem_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_is_lab boolean;
  v_teto numeric;
BEGIN
  SELECT COALESCE(is_lab, false) INTO v_is_lab FROM public.portfolios WHERE id = NEW.portfolio_id;
  v_teto := CASE WHEN COALESCE(v_is_lab, false) THEN 25 ELSE 10 END;
  IF NEW.alavancagem IS NULL OR NEW.alavancagem < 1 OR NEW.alavancagem > v_teto THEN
    RAISE EXCEPTION 'alavancagem % fora da faixa permitida (1-%) para este portfolio', NEW.alavancagem, v_teto
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS moedas_config_alavancagem_guard_trg ON public.moedas_config;
CREATE TRIGGER moedas_config_alavancagem_guard_trg
  BEFORE INSERT OR UPDATE ON public.moedas_config
  FOR EACH ROW EXECUTE FUNCTION public.moedas_config_alavancagem_guard();

-- 4) Caminho inverso: não deixar um portfólio sair do LAB carregando alavancagem > 10.
CREATE OR REPLACE FUNCTION public.portfolios_lab_downgrade_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE v_max numeric;
BEGIN
  IF COALESCE(OLD.is_lab, false) = true AND COALESCE(NEW.is_lab, false) = false THEN
    SELECT MAX(alavancagem) INTO v_max FROM public.moedas_config WHERE portfolio_id = NEW.id;
    IF v_max IS NOT NULL AND v_max > 10 THEN
      RAISE EXCEPTION 'portfolio tem moeda com alavancagem %x — acima do teto 10x fora do LAB. Reduza antes de tirar do laboratorio.', v_max
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS portfolios_lab_downgrade_guard_trg ON public.portfolios;
CREATE TRIGGER portfolios_lab_downgrade_guard_trg
  BEFORE UPDATE ON public.portfolios
  FOR EACH ROW EXECUTE FUNCTION public.portfolios_lab_downgrade_guard();

-- 5) Variante millionaire_lab (só aparece dentro do LAB — o app filtra o sufixo _lab).
INSERT INTO public.config_estrategias (
  estrategia, label, camadas, mult_volume, mult_desvio, desvio_pct, tp_pct, lados,
  trailing_tp, entrada_rsi
) VALUES (
  'millionaire_lab', 'Millionaire LAB (12 camadas)', 12, 2.0, 1.25, 1.0, 1.0, 'long+short',
  false, false
)
ON CONFLICT (estrategia) DO UPDATE SET
  label = EXCLUDED.label, camadas = EXCLUDED.camadas, mult_volume = EXCLUDED.mult_volume,
  mult_desvio = EXCLUDED.mult_desvio, desvio_pct = EXCLUDED.desvio_pct,
  tp_pct = EXCLUDED.tp_pct, lados = EXCLUDED.lados;