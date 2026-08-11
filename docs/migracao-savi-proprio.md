# Plano de Migração — Supabase Próprio (REIS)

FASE 0 — Preparação (30 min, sem risco)

0.1 Criar o projeto novo no painel do Supabase, na organização REIS (a que eu enxergo), região sa-east-1 (São Paulo — mesmo fuso, menor latência pro proxy BR).

0.2 Guardar do projeto novo: URL, anon key, service_role key (Settings → API).

0.3 ⚠️ Pegar a chave de criptografia das credenciais. Pergunta pro Lovable:

Qual secret das edge functions guarda a chave AES-GCM que
criptografa exchange_credentials (formato v2:...)? Me diga o NOME
do secret (não o valor) e onde vejo o valor no painel do Supabase
atual (Settings → Edge Functions → Secrets).

Sem essa chave, as credenciais restauradas são lixo — aí o plano B é recadastrar a API da HL no destino (5 min, indolor).

FASE 1 — Restaurar os dados (1h)

1.1 No projeto novo: SQL Editor → habilitar extensões antes de tudo:

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
```

1.2 Restaurar o backup_full.sql (84 MB não passa no editor web — via terminal):

```bash
psql "postgresql://postgres:[SENHA]@db.[REF-NOVO].supabase.co:5432/postgres" \
  -f backup_full.sql
```

1.3 Criar seu usuário: Authentication → Add user → seu e-mail/senha.
⚠️ O trigger block_new_signups veio no dump — se ele bloquear até criação manual, desabilita, cria o usuário, reabilita.

1.4 Remap do user_id (senão o app parece vazio):

```sql
-- pegar o id novo
select id, email from auth.users;

-- apontar tudo pro usuário novo
update public.portfolios            set user_id = '<ID_NOVO>';
update public.exchange_credentials  set user_id = '<ID_NOVO>';
```

1.5 Validar:

```sql
select count(*) from portfolios;        -- 18
select count(*) from ordens_log;        -- 1592
select count(*) from eventos_log;       -- ~465965
select key from internal_config;        -- 4 chaves, com engine_tick_secret
```

FASE 2 — O cérebro: edge functions + secrets (a mais delicada)

2.1 Pedir pro Lovable o pacote:

Vou migrar para um Supabase próprio. Me entregue:
1) A lista COMPLETA de edge functions do projeto com os arquivos
   (supabase/functions/*), incluindo _shared.
2) A lista de TODOS os secrets que elas usam (só os NOMES):
   chave AES das credenciais, X-Proxy-Auth, e o que mais existir.
3) O comando/config do pg_cron que agenda o engine-tick hoje
   (frequência, URL chamada, headers).
4) O código está espelhado em algum GitHub? Se sim, qual repo.

2.2 Deploy no projeto novo (via CLI, do repo):

```bash
supabase link --project-ref [REF-NOVO]
supabase functions deploy engine-tick
supabase functions deploy hl-flatten
supabase functions deploy close-coin
supabase functions deploy close-all
supabase functions deploy comando
supabase functions deploy reset-all
supabase functions deploy backfill-pnl
supabase functions deploy hl-universe-check
# + as demais que o Lovable listar
```

2.3 Secrets no projeto novo (Settings → Edge Functions → Secrets): colar os valores copiados do projeto velho. O engine_tick_secret já veio no banco — os outros (chave AES, proxy auth) vêm da Fase 0.3/2.1.

FASE 3 — O despertador: pg_cron

O item que o dump não trouxe. No SQL Editor do novo:

```sql
select cron.schedule(
  'engine-tick-1min',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://[REF-NOVO].supabase.co/functions/v1/engine-tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-engine-secret', (select value from internal_config
                          where key = 'engine_tick_secret')
    ),
    body := '{}'::jsonb
  );
  $$
);
```

(confere com o que o Lovable responder no 2.1.3 — se o formato atual for outro, replica o atual)

Validar: select * from cron.job; → 1 job, a cada minuto.

FASE 4 — Validação em paralelo (1–2 dias)

Os dois bancos rodando juntos. ⚠️ Detalhe crítico: só o VELHO fala com a Hyperliquid. No novo, antes de ligar o cron:

```sql
update internal_config set value = 'off' where key = 'native_hl_enabled';
```

Senão os dois motores mandam ordem na mesma conta → posição duplicada.

Checklist de aprovação do novo:

- last_tick_heartbeat atualizando a cada minuto
- Portfólios dry_run ($500 3-moedas, LAB) abrindo/fechando ciclo
- Dashboard conecta e mostra os 18 portfólios (frontend apontado pro novo — anon key + URL trocadas no Lovable ou no build)
- Zero erro de secret/permissão em eventos_log por 24h

FASE 5 — A troca (5 min, ponto de não-retorno)
1. Desligar o cron no VELHO (painel Lovable/Supabase antigo)
2. Re-rodar o dump das tabelas quentes pra pegar o delta dos 2 dias (ordens_log, eventos_log, moedas_estado, portfolios) — ou aceitar perder 2 dias de log fake
3. Ligar native_hl_enabled = on no novo
4. Frontend definitivo apontando pro novo
5. Observar 24h

Rollback: religar o cron velho, desligar o novo. Por isso o velho não morre já.

O que fica pro depois (não bloqueia)
- Proxy VPS: aceita chamadas de qualquer origem com o header certo — só confirmar que o secret X-Proxy-Auth foi junto
- Chave testnet HL: expira ~91d de qualquer jeito, recadastrar quando vencer
- Apagar o projeto velho: só depois de 1 semana do novo estável
