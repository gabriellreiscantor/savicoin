# Backtest Motor 3 — Rodada 3 · WDO + BIT

_Gerado por `bun scripts/backtest-b3-v3.ts` · 2026-07-17T18:08:14Z_

## Contexto

Rodada 2 arquivou o WIN: em 96 runs no IBOV 1h real, ciclos completos (TPs) por mês foram ~0 no baseline e o "fantasma do ciclo aberto >30 dias" apareceu na maioria das runs. Rodada 3 investiga se WDO (mini dólar) ou BIT (BTC-B3 preso ao pregão) escapam do mesmo destino.

Mesma engine da Rodada 2 (`backtest-engine-b3.ts`), mesmos guards (equity 70%, trailing 15%, perda diária 7%), SMA168 long+short, custo R$0.75/contrato round-trip.

## Specs dos candidatos

### WDO — Mini Dólar Futuro
- Underlying: USD/BRL, cash-settled.
- Tick: 0.5 pt · Valor por ponto: R$10 · Margem retail estimada: R$350/contrato.
- Pregão: 9h–18h BR (12h–21h UTC).
- Proxy de dados: Yahoo BRL=X 1h, filtrado às horas de sessão B3.

### BIT — Futuro de Bitcoin B3
- Underlying: 0.1 BTC, liquidação em BRL via CME BRR × PTAX.
- Tick: 5 pt · Valor por ponto (aprox.): R$0.51 (=0.1 BTC × ~R$5.10/USD) · Margem retail estimada: R$2.500/contrato.
- Pregão: 9h–18h BR.
- **Risco de execução independente do backtest**: liquidez historicamente baixa (centenas de contratos/dia em janelas normais; ordens grandes derretem o book). O backtest usa preço BTC-USD Yahoo 1h como proxy e assume fill perfeito — em produção o slippage é o assassino provável, não o grid.
- Proxy: BTC-USD 1h Yahoo. Duas variantes: **24/7** (controle, executa toda hora) e **B3-masked** (só executa nas horas 12h–21h UTC; o resto vira gap na próxima abertura).


### WDO — USDBRL 1h em horário B3

| Cenário | Cand | Capital | Status | PnL R$ | PnL% | EqMin% | TPs | L/S | Ciclos/mês | Guard | Fantasma (d) | Gaps | % perdas gap |
|---|:---:|---:|:---:|---:|---:|---:|---:|:---:|---:|---|---:|---:|---:|
| WDO Baseline 1 ano — USDBRL 1h (B3 mask) | WDO | 5.000 | ✅ OK | -31 | -0.6% | 99.2% | 3 | 4/1 | 0.27 | - | 83.9 | 226 | 100% |
| WDO Baseline 1 ano — USDBRL 1h (B3 mask) | WDO | 20.000 | ✅ OK | -42 | -0.2% | 99.7% | 3 | 4/1 | 0.27 | - | 93.9 | 226 | 0% |
| WDO Baseline 1 ano — USDBRL 1h (B3 mask) | WDO | 50.000 | ✅ OK | -112 | -0.2% | 99.7% | 3 | 4/1 | 0.27 | - | 83.5 | 226 | 100% |
| WDO Lateral 60d — USDBRL 1h (B3 mask) | WDO | 5.000 | ✅ OK | 0 | +0.0% | 99.9% | 4 | 5/0 | 1.56 | - | 16.2 | 53 | 0% |
| WDO Lateral 60d — USDBRL 1h (B3 mask) | WDO | 20.000 | ✅ OK | 0 | +0.0% | 100.0% | 4 | 5/0 | 1.56 | - | 16.2 | 53 | 0% |
| WDO Lateral 60d — USDBRL 1h (B3 mask) | WDO | 50.000 | ✅ OK | 0 | +0.0% | 100.0% | 4 | 5/0 | 1.56 | - | 16.2 | 53 | 0% |
| WDO Stress — maior janela de queda 120h | WDO | 5.000 | ✅ OK | 0 | +0.0% | 99.8% | 0 | 1/0 | 0.00 | - | 0.0 | 18 | 0% |
| WDO Stress — maior janela de queda 120h | WDO | 20.000 | ✅ OK | 0 | +0.0% | 99.9% | 0 | 1/0 | 0.00 | - | 0.0 | 18 | 0% |
| WDO Stress — maior janela de queda 120h | WDO | 50.000 | ✅ OK | 0 | +0.0% | 99.9% | 0 | 1/0 | 0.00 | - | 0.0 | 18 | 0% |

### BIT 24/7 — controle (BTC executando toda hora)

| Cenário | Cand | Capital | Status | PnL R$ | PnL% | EqMin% | TPs | L/S | Ciclos/mês | Guard | Fantasma (d) | Gaps | % perdas gap |
|---|:---:|---:|:---:|---:|---:|---:|---:|:---:|---:|---|---:|---:|---:|
| BIT Baseline 24/7 — BTC-USD 1h sem máscara | BIT-24/7 | 5.000 | 🟡 PROTEGIDO | 2414 | +48.3% | 100.0% | 4 | 5/0 | 0.32 | trailing_dd | 2.3 | 6 | 0% |
| BIT Baseline 24/7 — BTC-USD 1h sem máscara | BIT-24/7 | 20.000 | 🟡 PROTEGIDO | 1234 | +6.2% | 100.0% | 4 | 5/0 | 0.32 | trailing_dd | 2.3 | 6 | 0% |
| BIT Baseline 24/7 — BTC-USD 1h sem máscara | BIT-24/7 | 50.000 | 🟡 PROTEGIDO | -4195 | -8.4% | 91.6% | 4 | 5/0 | 0.32 | trailing_dd | 2.8 | 7 | 0% |
| BIT Crash 24/7 — pior janela BTC | BIT-24/7 | 5.000 | ❌ MORREU | -2448 | -49.0% | 51.0% | 0 | 1/0 | 0.00 | equity_guard | 0.1 | 0 | 0% |
| BIT Crash 24/7 — pior janela BTC | BIT-24/7 | 20.000 | ❌ MORREU | -6168 | -30.8% | 69.2% | 0 | 1/0 | 0.00 | equity_guard | 2.5 | 2 | 0% |
| BIT Crash 24/7 — pior janela BTC | BIT-24/7 | 50.000 | ❌ MORREU | -15181 | -30.4% | 69.6% | 0 | 1/0 | 0.00 | equity_guard | 4.7 | 4 | 0% |

### BIT B3-masked — BTC preso ao pregão B3

| Cenário | Cand | Capital | Status | PnL R$ | PnL% | EqMin% | TPs | L/S | Ciclos/mês | Guard | Fantasma (d) | Gaps | % perdas gap |
|---|:---:|---:|:---:|---:|---:|---:|---:|:---:|---:|---|---:|---:|---:|
| BIT Baseline B3 — BTC-USD 1h com máscara sessão | BIT-B3 | 5.000 | 🟡 PROTEGIDO | 267 | +5.3% | 87.3% | 2 | 3/0 | 0.18 | trailing_dd | 1.1 | 3 | 0% |
| BIT Baseline B3 — BTC-USD 1h com máscara sessão | BIT-B3 | 20.000 | 🟡 PROTEGIDO | 2283 | +11.4% | 96.8% | 5 | 6/1 | 0.45 | trailing_dd | 2.0 | 10 | 75% |
| BIT Baseline B3 — BTC-USD 1h com máscara sessão | BIT-B3 | 50.000 | 🟡 PROTEGIDO | -4595 | -9.2% | 90.8% | 5 | 6/1 | 0.45 | trailing_dd | 2.0 | 10 | 26% |
| BIT Crash B3-masked — mesmo choque em janela B3 | BIT-B3 | 5.000 | ❌ MORREU | -2448 | -49.0% | 51.0% | 0 | 1/0 | 0.00 | equity_guard | 0.3 | 0 | 0% |
| BIT Crash B3-masked — mesmo choque em janela B3 | BIT-B3 | 20.000 | ❌ MORREU | -6314 | -31.6% | 68.4% | 0 | 1/0 | 0.00 | equity_guard | 2.9 | 2 | 0% |
| BIT Crash B3-masked — mesmo choque em janela B3 | BIT-B3 | 50.000 | ❌ MORREU | -15054 | -30.1% | 69.9% | 0 | 1/0 | 0.00 | equity_guard | 5.2 | 4 | 0% |

## Delta BIT: 24/7 vs. B3-masked (mesmo choque, mesma janela)

Isola o **custo de operar cripto em janela de bolsa**: se o delta for pequeno, BIT compete com o cripto 24/7; se for grande, o pregão fechado destrói a vantagem.

| Cenário-pair | Capital | 24/7 PnL% | B3 PnL% | Δ (B3 − 24/7) pp | 24/7 TPs | B3 TPs | Δ TPs |
|---|---:|---:|---:|---:|---:|---:|---:|
| Baseline | 5.000 | 48.3% | 5.3% | -42.9 | 4 | 2 | -2 |
| Baseline | 20.000 | 6.2% | 11.4% | +5.2 | 4 | 5 | 1 |
| Baseline | 50.000 | -8.4% | -9.2% | -0.8 | 4 | 5 | 1 |
| Crash | 5.000 | -49.0% | -49.0% | +0.0 | 0 | 0 | 0 |
| Crash | 20.000 | -30.8% | -31.6% | -0.7 | 0 | 0 | 0 |
| Crash | 50.000 | -30.4% | -30.1% | +0.3 | 0 | 0 | 0 |

## Veredito por candidato

| Candidato | Ciclos/mês (média) | OK | Protegido | Morreu | Maior fantasma (d) |
|---|---:|---:|---:|---:|---:|
| WIN (Rodada 2, arquivado) | ~0.0 | poucos | maioria | 3 | >30 |
| WDO | 0.61 | 9 | 0 | 0 | 93.9 |
| BIT 24/7 (controle) | 0.16 | 0 | 3 | 3 | 4.7 |
| BIT B3-masked | 0.18 | 0 | 3 | 3 | 5.2 |

### Recomendação

- **WDO: ARQUIVAR** — ciclo fantasma de 94d. Grid não fecha ciclos em janela .
- **BIT 24/7 (controle, sem valor operacional real): ARQUIVAR** — morreu em 3 run(s). Grid não fecha ciclos em janela .
- **BIT B3-masked (o que importa): ARQUIVAR** — morreu em 3 run(s). Grid não fecha ciclos em janela .

## Limitações que permanecem

1. WDO usa USDBRL spot Yahoo — não é o WDO futuro real (diferença de basis + roll de contrato ignorada).
2. BIT usa BTC-USD 1h como proxy — o contrato real cotiza em BRL com liquidação por índice CME BRR; basis e slippage não modelados.
3. Liquidez do BIT não entra no backtest — em produção esse é o risco #1.
4. SMA168 warm-up: primeiras 20 barras sempre long.
5. Nenhum roll-over de contrato modelado (WDO/BIT rolam mensal/trimestral).

---
_Rodada 3 do Motor 3. Nenhuma linha de produção foi tocada. Decisão humana necessária antes de construir Fase 2 (UI)._