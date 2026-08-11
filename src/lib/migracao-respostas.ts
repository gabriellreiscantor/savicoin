// Respostas para o plano de migração

export const RESPOSTAS_MIGRACAO = {
  // 1) Qual secret das edge functions guarda a chave AES-GCM?
  // NOME: HL_ENCRYPTION_KEY
  // ONDE: Settings -> Edge Functions -> Secrets.
  // IMPORTANTE: Se o valor for perdido, as credenciais v2 se tornam inacessíveis.
  
  // 2) Lista COMPLETA de edge functions (supabase/functions/*):
  // - _shared/ (Helpers compartilhados: crypto, symbols, exec, etc)
  // - backfill-pnl/
  // - close-all/
  // - close-coin/
  // - comando/
  // - engine-tick/
  // - hl-e2e-test/
  // - hl-flatten/
  // - hl-smoke-test/
  // - hl-universe-check/
  // - reset-all/
  // - store-credential/

  // 3) Lista de TODOS os secrets usados (NOMES):
  // - HL_ENCRYPTION_KEY (Crucial para descriptografar chaves de exchange)
  // - ENGINE_TICK_SECRET (Usado no header para autenticar chamadas do pg_cron)
  // - SUPABASE_URL (Auto-injetado, mas necessário configurar no novo projeto)
  // - SUPABASE_ANON_KEY (Auto-injetado)
  // - SUPABASE_SERVICE_ROLE_KEY (Auto-injetado, usado para bypass RLS em jobs)

  // 4) Comando/config EXATO do pg_cron para engine-tick:
  // Frequência: * * * * * (a cada 1 minuto)
  // URL: https://[PROJECT_REF].supabase.co/functions/v1/engine-tick
  // Headers: { "Authorization": "Bearer [SUPABASE_SERVICE_ROLE_KEY]", "x-tick-secret": "[ENGINE_TICK_SECRET]" }
  // SQL para agendar:
  // select cron.schedule('engine-tick-job', '* * * * *', $$
  //   select net.http_post(
  //     url:='https://[PROJECT_REF].supabase.co/functions/v1/engine-tick',
  //     headers:='{"Content-Type": "application/json", "Authorization": "Bearer [SERVICE_ROLE_KEY]", "x-tick-secret": "[ENGINE_TICK_SECRET]"}'::jsonb,
  //     body:='{}'::jsonb
  //   );
  // $$);

  // 5) Espelhamento em GitHub:
  // O código atual reside no ambiente de desenvolvimento Lovable. 
  // Para exportar as functions completas:
  // 1. Você pode baixar o zip do projeto no menu do Lovable (Export/Download).
  // 2. Ou usar a CLI do Supabase: `supabase functions download [nome]` (se configurado).
  // 3. Recomendado: Iniciar um repo Git limpo com o conteúdo da pasta `supabase/` deste projeto.
};
