# Backtest Motor 3 — B3 Mini Índice (Fase 1, exploratória)

_Gerado por `bun scripts/backtest-b3.ts` · 2026-07-17T08:20:40Z_

## Setup

- **Instrumento**: WIN (Mini Ibovespa) · valor por ponto R$0.20 · margem/contrato R$250 · lote inteiro
- **Estratégia**: `ai` (max_so=5, desvio=1.5%, mult_desv=1.5, mult_vol=1.5, tp=1.5%)
- **Stop loss**: 6% · **Fees**: R$0.75/contrato round-trip · **Guards**: equity 70% · trailing 15% · perda-dia 7%
- **Capitais**: R$5000, R$20000, R$50000
- **Dados**: Yahoo Finance `^BVSP` diário (COVID mar/2020, eleições 2022, baseline 2024, lateral 60d) + 1 cenário sintético de circuit breakers.

## Limitações honestas

1. **Proxy é otimista**: ^BVSP (índice) não tem o gap de rolagem do futuro WIN, nem o spread de corretora. Resultado real tende a ser 5–15% pior.
2. **Granularidade diária**: cada dia foi expandido em 6 candles determinísticos a partir do OHLC (path bull: O→L→H→C; bear: O→H→L→C). Wicks intra-hora reais são mais violentos.
3. **Circuit breaker heurístico**: dias com queda ≥10% marcam os 2 últimos candles como não-fillable. Reproduz o congelamento mas suaviza o timing exato.
4. **Sem funding, sem taxa de rolagem, sem custo de corretora premium**: só emolumentos B3 estimados.
5. **One-way**: sem hedge long+short. Só long.

## Tabela de sobrevivência

_Status: **OK** = sem guard disparado · **PROTEGIDO** = trailing_dd fechou tudo (proteção funcionou; PnL final é o realizado até então) · **MORREU** = equity_guard 70% cortou ou equity caiu abaixo de 30% do capital._

| Cenário | Capital | 1ª ordem | Contratos | Status | PnL (R$) | PnL % | Eq.Min% | TPs | Stops | SOmax | Guard | Gaps | Skipped SOs | % perdas via gap |
|---|---:|---:|---:|:---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|
| Circuit Breaker Sintético — pior caso | 5.000 | 250 | 1 | 🟡 PROTEGIDO | -1201 | -24.0% | 76.0% | 0 | 1 | 0 | trailing_dd @6 | 1 | 1 | 100% |
| Circuit Breaker Sintético — pior caso | 20.000 | 500 | 2 | 🟡 PROTEGIDO | -2915 | -14.6% | 85.4% | 0 | 1 | 0 | trailing_dd @13 | 1 | 1 | 82% |
| Circuit Breaker Sintético — pior caso | 50.000 | 1250 | 5 | 🟡 PROTEGIDO | -7288 | -14.6% | 85.4% | 0 | 1 | 0 | trailing_dd @13 | 1 | 1 | 82% |
| COVID Crash IBOV — Fev–Abr/2020 | 5.000 | 250 | 1 | 🟡 PROTEGIDO | -547 | -10.9% | 89.1% | 1 | 0 | 0 | trailing_dd @27 | 2 | 0 | 0% |
| COVID Crash IBOV — Fev–Abr/2020 | 20.000 | 500 | 2 | 🟡 PROTEGIDO | -5218 | -26.1% | 73.9% | 1 | 0 | 0 | trailing_dd @33 | 3 | 0 | 0% |
| COVID Crash IBOV — Fev–Abr/2020 | 50.000 | 1250 | 5 | 🟡 PROTEGIDO | -13547 | -27.1% | 72.9% | 1 | 0 | 0 | trailing_dd @33 | 3 | 0 | 0% |
| Eleições 2022 — Set–Nov/2022 | 5.000 | 250 | 1 | 🟡 PROTEGIDO | -510 | -10.2% | 89.8% | 1 | 0 | 0 | trailing_dd @26 | 3 | 0 | 0% |
| Eleições 2022 — Set–Nov/2022 | 20.000 | 500 | 2 | 🟡 PROTEGIDO | -540 | -2.7% | 95.7% | 2 | 0 | 1 | trailing_dd @64 | 7 | 0 | 0% |
| Eleições 2022 — Set–Nov/2022 | 50.000 | 1250 | 5 | 🟡 PROTEGIDO | -1390 | -2.8% | 95.5% | 2 | 0 | 1 | trailing_dd @64 | 7 | 0 | 0% |
| Baseline 1 ano — 2024 | 5.000 | 250 | 1 | 🟡 PROTEGIDO | 2246 | 44.9% | 100.0% | 9 | 0 | 0 | trailing_dd @250 | 30 | 0 | 0% |
| Baseline 1 ano — 2024 | 20.000 | 500 | 2 | 🟡 PROTEGIDO | 2827 | 14.1% | 100.0% | 9 | 0 | 0 | trailing_dd @298 | 34 | 0 | 0% |
| Baseline 1 ano — 2024 | 50.000 | 1250 | 5 | 🟡 PROTEGIDO | 6773 | 13.5% | 100.0% | 9 | 0 | 0 | trailing_dd @298 | 34 | 0 | 0% |
| Lateral Calmo — últimos 60 pregões | 5.000 | 250 | 1 | 🟡 PROTEGIDO | -306 | -6.1% | 93.9% | 1 | 0 | 0 | trailing_dd @40 | 2 | 0 | 0% |
| Lateral Calmo — últimos 60 pregões | 20.000 | 500 | 2 | 🟡 PROTEGIDO | -1902 | -9.5% | 90.5% | 1 | 0 | 0 | trailing_dd @118 | 11 | 0 | 0% |
| Lateral Calmo — últimos 60 pregões | 50.000 | 1250 | 5 | 🟡 PROTEGIDO | -3718 | -7.4% | 92.6% | 1 | 0 | 0 | trailing_dd @88 | 9 | 0 | 0% |

## Autópsia dos gaps

_A pergunta central: o gap de abertura da B3 mata o grid?_

| Cenário | Capital | Ganhos intraday | Perdas intraday | Ganhos via gap | **Perdas via gap** | Gaps que pularam SO | CB candles |
|---|---:|---:|---:|---:|---:|---:|---:|
| Circuit Breaker Sintético — pior caso | 5000 | +0 | -0 | +0 | **-1201** | 1 | 2 |
| Circuit Breaker Sintético — pior caso | 20000 | +0 | -514 | +0 | **-2402** | 1 | 2 |
| Circuit Breaker Sintético — pior caso | 50000 | +0 | -1285 | +0 | **-6004** | 1 | 2 |
| COVID Crash IBOV — Fev–Abr/2020 | 5000 | +342 | -889 | +0 | **-0** | 0 | 10 |
| COVID Crash IBOV — Fev–Abr/2020 | 20000 | +685 | -5903 | +0 | **-0** | 0 | 10 |
| COVID Crash IBOV — Fev–Abr/2020 | 50000 | +1712 | -15259 | +0 | **-0** | 0 | 10 |
| Eleições 2022 — Set–Nov/2022 | 5000 | +328 | -837 | +0 | **-0** | 0 | 0 |
| Eleições 2022 — Set–Nov/2022 | 20000 | +2304 | -2844 | +0 | **-0** | 0 | 0 |
| Eleições 2022 — Set–Nov/2022 | 50000 | +5924 | -7314 | +0 | **-0** | 0 | 0 |
| Baseline 1 ano — 2024 | 5000 | +3311 | -1065 | +0 | **-0** | 0 | 0 |
| Baseline 1 ano — 2024 | 20000 | +6622 | -3796 | +0 | **-0** | 0 | 0 |
| Baseline 1 ano — 2024 | 50000 | +16555 | -9783 | +0 | **-0** | 0 | 0 |
| Lateral Calmo — últimos 60 pregões | 5000 | +405 | -711 | +0 | **-0** | 0 | 0 |
| Lateral Calmo — últimos 60 pregões | 20000 | +810 | -2712 | +0 | **-0** | 0 | 0 |
| Lateral Calmo — últimos 60 pregões | 50000 | +2024 | -5742 | +0 | **-0** | 0 | 0 |

## Veredito automático

- **COVID sobreviveu (não morreu)?** SIM em todos capitais → R$5000=PROTEGIDO (-10.9%) · R$20000=PROTEGIDO (-26.1%) · R$50000=PROTEGIDO (-27.1%)
- **Circuit Breaker sintético (não morreu)?** SIM → R$5000=PROTEGIDO (-24.0%) · R$20000=PROTEGIDO (-14.6%) · R$50000=PROTEGIDO (-14.6%)
- **Eleições 2022 (chicote)?** → R$5000=PROTEGIDO -10.2% · R$20000=PROTEGIDO -2.7% · R$50000=PROTEGIDO -2.8%
- **Rentabilidade baseline lateral 2024 (média)**: 8.26%
- **Perdas via gap (média geral)**: 17.7% do total de perdas realizadas.
- **Contagem de status**: 0 OK / 15 PROTEGIDO / 0 MORREU (15 runs).

### Diagnóstico

🟡 **PROTEGIDO na maioria** — 15/15 runs tripparam trailing_dd 15%. O guard fez o trabalho, mas o grid está muito propenso a paradas: sinal de que os parâmetros não casam com a volatilidade do IBOV. Antes de Fase 2:
  - grade mais rasa (max_so 3 em vez de 5)
  - first_order menor por camada (menos margem exposta em floating loss)
  - trailing_dd talvez mais folgado (25%) OU stop mais apertado (3–4%) — testar as duas variantes
  - filtro de tendência: não abrir depois de gap > −3%

_Gaps respondem por 18% das perdas. Não é o vilão dominante; o problema (quando há) é o floating loss intraday puxando trailing_dd._

---
_Este relatório é a Fase 1 do Motor 3. Fase 2 (UI) e Fase 3 (executor real) só depois do OK humano._