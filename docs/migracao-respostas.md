# Plano de Migração - SAVI Hyperliquid

Este documento contém as informações técnicas necessárias para migrar o backend para um projeto Supabase próprio (Organização REIS).

## 1. Segredos de Criptografia (Secrets)

O segredo que guarda a chave **AES-256-GCM** utilizada para criptografar as `exchange_credentials` (no formato `v2:...`) é o:

**NOME DO SECRET:** `HL_ENCRYPTION_KEY`

**Como obter/ver:**
1. No painel do Supabase atual (Lovable Cloud), navegue até **Settings** → **Edge Functions** → **Secrets**.
2. O valor deve ser copiado e colado exatamente igual no novo projeto Supabase para que as chaves existentes possam ser descriptografadas. 
3. *Nota:* Se você não tiver acesso direto para ver o valor (por ser gerenciado), precisará recadastrar as chaves no novo ambiente ou pedir o valor original.

## 2. Lista de Edge Functions

Localizadas em `supabase/functions/`:

- **_shared/**: Contém a lógica central (Hyperliquid SDK, criptografia, execução nativa, cálculo de grade).
- **backfill-pnl**: Recupera histórico de lucros.
- **close-all**: Fecha todas as posições de um portfólio.
- **close-coin**: Fecha uma moeda específica.
- **comando**: Processa comandos manuais (pausar, resetar).
- **engine-tick**: **O CORAÇÃO DO BOT.** Executa a cada minuto para verificar sinais e gerenciar ordens.
- **hl-e2e-test**: Teste fim-a-fim de conectividade.
- **hl-flatten**: Limpeza forçada de conta.
- **hl-smoke-test**: Valida assinatura EIP-712.
- **hl-universe-check**: Valida se as moedas existem no par HL (Mainnet/Testnet).
- **reset-all**: Reseta estado local de um portfólio.
- **store-credential**: Salva novas chaves de API com criptografia.

## 3. Lista de Secrets (Nomes)

Você deve configurar estes nomes no novo Supabase:

1. `HL_ENCRYPTION_KEY`: Chave mestre de criptografia.
2. `ENGINE_TICK_SECRET`: Senha para autorizar o disparo do cron.
3. `SUPABASE_URL`: (Configurado automaticamente pelo Supabase).
4. `SUPABASE_SERVICE_ROLE_KEY`: (Configurado automaticamente, usado para permissões totais).

## 4. Agendamento (pg_cron)

O bot depende do `engine-tick` rodando a cada minuto.

**Configuração Sugerida:**
- **Frequência:** `* * * * *` (Todo minuto).
- **URL:** `https://[SEU-PROJETO].supabase.co/functions/v1/engine-tick`
- **Headers:** Requer `Authorization: Bearer [SERVICE_ROLE_KEY]` e `x-tick-secret: [VALOR-DO-SECRET]`.

**SQL para execução no SQL Editor do novo projeto:**
```sql
-- Habilita a extensão se não estiver ativa
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Agenda o Tick do Robô
select cron.schedule(
  'savi-engine-tick',
  '* * * * *',
  $$
  select net.http_post(
    url:='https://[SEU_PROJECT_REF].supabase.co/functions/v1/engine-tick',
    headers:='{"Content-Type": "application/json", "Authorization": "Bearer [SUA_SERVICE_ROLE_KEY]", "x-tick-secret": "[SEU_ENGINE_TICK_SECRET]"}'::jsonb,
    body:='{}'::jsonb
  );
  $$
);
```

## 5. Código e Exportação

O código não está em um repositório GitHub público automático do Lovable.

**Como exportar:**
1. **Pelo Lovable:** Use o botão **Download/Export** no topo da interface para baixar o `.zip` completo. A pasta `supabase/functions` contém todo o código Deno.
2. **Deploy:** Com a CLI do Supabase instalada (`npm install supabase`), você pode dar deploy no novo projeto:
   `supabase functions deploy --project-ref [NOVO-REF]`

---
*Este documento foi gerado para auxiliar a migração do projeto SaviCoin.*
