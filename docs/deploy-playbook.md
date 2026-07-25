# Deploy Playbook — engine-tick (e outras edges críticas)

## Regra de ouro

**Nunca liberar `kill_switch` de um portfólio antes do heartbeat do motor voltar a bater.** O watchdog roda a cada ~1 min e compara `internal_config.last_tick_heartbeat` com `now()`. Se o heartbeat estiver >3 min velho, ele re-trippa o `kill_switch` — mesmo que você tenha acabado de liberar.

## Sequência obrigatória de deploy

```
1. Ler o código a ser deployado. Buscar:
   - duplicate identifier (`const X` declarado 2x no mesmo bloco)
   - imports quebrados
   - chaves não balanceadas

2. Deploy: supabase--deploy_edge_functions engine-tick

3. Smoke de boot (SEM auth, SEM side-effects):
     curl -sS "$SUPABASE_URL/functions/v1/engine-tick?health=1"
   Esperado: 200 {"ok": true, "boot": "ok"}
   Se não retornar 200 em ≤5s: BOOT FAILURE. NÃO liberar nada, ler logs.

4. Aguardar 1º tick real (~60s): confirmar que
     SELECT value FROM internal_config WHERE key='last_tick_heartbeat'
   avançou para timestamp recente (< 90s de idade).

5. SÓ ENTÃO: UPDATE portfolios SET kill_switch=false, watchdog_tripped_at=NULL
   WHERE id IN (...)
```

## Incidente que originou esse playbook

- **23/07 19:57 UTC**: deploy do patch mirror-guard deixou `const size` declarado 2× em `native-exec.ts`. `Deno.serve` recusou o módulo. Motor parou.
- **23/07 20:01 UTC**: watchdog trippou 3 portfólios ativos. **Ninguém foi avisado** (vacina 1 não existia ainda).
- **25/07 08:10 UTC**: fix aplicado, `kill_switch` liberado antes do 1º tick.
- **25/07 08:11 UTC**: watchdog rodou e viu heartbeat ainda velho → **re-trippou tudo**. 4 dias perdidos + 15 segundos perdidos.

Passos 3–5 acima **fecham** essa janela.

## Vacinas ativas

- **`engine_watchdog_check()`**: quando trippa, grava evento `error` `⛔ MOTOR PARADO — watchdog ativou proteção` no feed de cada portfólio afetado.
- **`GET /engine-tick?health=1`**: importa o módulo e responde 200 sem processar tick. Se o import quebrar, retorna 5xx/timeout.

## Rotação de secrets / mudança de código do `_shared/`

Sempre que mexer em `_shared/native-exec.ts`, `_shared/bybit-client.ts`, `_shared/hl-crypto.ts`, ou qualquer coisa que o `engine-tick` importe: **redeploy do `engine-tick` obrigatório** (mesmo que a edge alvo seja outra), e passar por essa sequência.
