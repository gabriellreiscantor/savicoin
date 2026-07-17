# Motor 3 — B3: Pesquisa de Executor Real (Fase 3, NÃO iniciada)

> **Status**: rascunho placeholder. Nenhuma linha de código de execução foi
> escrita. Este documento existe pra registrar as opções e destravar a decisão
> DEPOIS que Fase 1 (backtest) e Fase 2 (UI dry-run) aprovarem.

## Opções técnicas conhecidas

### 1. MetaTrader 5 (MT5) via Python API
- **Como**: `MetaTrader5` package (pip). Roda em Windows preferencialmente,
  com Wine em Linux funcionando parcialmente.
- **Corretoras BR**: Genial, XP (via MT5), Clear (via MT5), Modal.
- **Latência**: 50–200ms típico. Bom pra swing/day-trade, ruim pra HFT.
- **Custo**: MT5 é gratuito. Corretagem varia por corretora.
- **Vantagens**: API estável, docs boas, comunidade grande.
- **Desvantagens**: requer Windows (ou VM), não é async-friendly, roda "por
  fora" do nosso engine — precisamos de um bridge (WebSocket local ou
  Redis).

### 2. Profit / Nelogica DLL
- **Como**: DLL nativa Windows exposta via .NET/Delphi. Existe wrapper
  Python de terceiros (não oficial).
- **Corretoras BR**: qualquer uma que homologue Profit (a maioria).
- **Latência**: <50ms (é o que day-traders profissionais usam).
- **Custo**: licença Profit Ultra R$150–300/mês.
- **Vantagens**: mais próxima do DMA, feed de dados profissional, dados
  intraday granulares.
- **Desvantagens**: Windows-only, DLL sem docs abertas, dependência de
  vendor.

### 3. DMA direto na B3 (via corretora institucional)
- **Como**: FIX protocol. Corretora oferece feed + roteamento.
- **Corretoras BR**: XP Institucional, BTG, Itaú BBA.
- **Latência**: <10ms.
- **Custo**: fee mensal (R$3–10k), volume mínimo, escritório PJ.
- **Vantagens**: profissional, sem intermediário.
- **Desvantagens**: pesado, requer contrato B2B, não faz sentido pra retail.

### 4. API REST / WebSocket de corretoras retail
- **Corretoras**: TradersClub, Rico API (limitada), Warren.
- **Estado**: mercado BR fragmentado, APIs jovens e mudam de versão.
- **Latência**: 100–500ms.
- **Vantagens**: nativo web/cloud, sem Windows.
- **Desvantagens**: cobertura limitada de instrumentos derivativos.

## Requisitos pro executor Motor 3

Independente da rota:
- Conta PJ ou PF com corretora que suporte a API escolhida
- Instrumento habilitado (WIN, WDO — day-trade)
- Depósito de margem suficiente pro tamanho de grade
- Bridge entre a API da corretora e nosso engine (`engine-tick` equivalente
  pra B3) — WebSocket local ou HTTP polling
- Circuit breaker próprio: se a B3 congelar, a gente CONGELA também (não
  tenta reenviar ordem que vai voltar 555)
- Kill-switch idêntico ao cripto: watchdog e trailing_dd
- Auditoria: cada `ordens_log` grava o ID da corretora + status FIX

## Decisão

**Adiada até**:
1. Fase 1 aprovar → grid sobrevive nos cenários historicamente ruins do IBOV.
2. Fase 2 rodar em dry_run com simfill B3 por 3+ meses e reproduzir os números
   do backtest com no máximo 20% de desvio.

Sem isso, execução real vira aposta cega em cima da matemática. E aqui não
faz aposta cega.
