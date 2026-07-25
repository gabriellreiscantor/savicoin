UPDATE public.portfolios SET kill_switch=false, watchdog_tripped_at=NULL WHERE id IN ('1dd106cf-f2c5-434a-b58e-a11262c6d0cd','53dc5c3f-a2b6-42a3-9c3f-20ccec43db6f');
INSERT INTO public.eventos_log(portfolio_id, nivel, mensagem) VALUES
('1dd106cf-f2c5-434a-b58e-a11262c6d0cd','info','[FIX] engine-tick boot restaurado (duplicate size decl removida em native-exec.ts:487); kill_switch liberado, watchdog resetado.'),
('53dc5c3f-a2b6-42a3-9c3f-20ccec43db6f','info','[FIX] engine-tick boot restaurado (duplicate size decl removida em native-exec.ts:487); kill_switch liberado, watchdog resetado.');