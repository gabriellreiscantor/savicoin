# Backtest B3 — Quebra Mensal (WIN + WDO)

_Gerado por `bun scripts/backtest-b3-mensal.ts` · 2026-07-17T18:58:22Z_

Base: resultados existentes da Rodada 2 (WIN) e Rodada 3 (WDO), capital R$20.000, modo ai (max_so=5, desvio 1.5, mult 1.5, tp 1.5%), custo R$0.75/contrato round-trip. Janela: dado 1h real do Yahoo (^BVSP e USDBRL) — cobre aprox. jul/2025 → jul/2026.

> "Dias com ciclo preso" = pregões do mês em que havia posição aberta e nenhum TP/stop/guard fechou nesse dia.


## WIN · baseline 1h · SMA168 long+short

Cenário: **Baseline 1 ano — 1h real** · 1805 candles · TPs totais: 0 · Stops: 0 · Guard: trailing_dd · Eq.min: 83.1% · PnL total: R$-3372 (-16.86%)

| Mês | PnL R$ | PnL % (do capital) | TPs | Stops | Opens | SOs | Dias c/ ciclo preso | Pregões no mês |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2025-07 | -3372 | -16.86% | 0 | 0 | 1 | 1 | 5 | 20 |
| 2025-08 | 0 | +0.00% | 0 | 0 | 0 | 0 | 0 | 21 |
| 2025-09 | 0 | +0.00% | 0 | 0 | 0 | 0 | 0 | 22 |
| 2025-10 | 0 | +0.00% | 0 | 0 | 0 | 0 | 0 | 23 |
| 2025-11 | 0 | +0.00% | 0 | 0 | 0 | 0 | 0 | 19 |
| 2025-12 | 0 | +0.00% | 0 | 0 | 0 | 0 | 0 | 20 |
| 2026-01 | 0 | +0.00% | 0 | 0 | 0 | 0 | 0 | 21 |
| 2026-02 | 0 | +0.00% | 0 | 0 | 0 | 0 | 0 | 18 |
| 2026-03 | 0 | +0.00% | 0 | 0 | 0 | 0 | 0 | 22 |
| 2026-04 | 0 | +0.00% | 0 | 0 | 0 | 0 | 0 | 20 |
| 2026-05 | 0 | +0.00% | 0 | 0 | 0 | 0 | 0 | 20 |
| 2026-06 | 0 | +0.00% | 0 | 0 | 0 | 0 | 0 | 21 |
| 2026-07 | 0 | +0.00% | 0 | 0 | 0 | 0 | 0 | 13 |

**Resumo**: 13 meses · 0 TPs · 5/260 pregões com ciclo preso (1.9%).


## WDO · baseline 1h · long-only

Cenário: **WDO Baseline 1 ano — USDBRL 1h (B3 mask)** · 2340 candles · TPs totais: 7 · Stops: 1 · Guard: — · Eq.min: 99.8% · PnL total: R$-42 (-0.21%)

| Mês | PnL R$ | PnL % (do capital) | TPs | Stops | Opens | SOs | Dias c/ ciclo preso | Pregões no mês |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 2025-08 | 0 | +0.00% | 0 | 0 | 1 | 0 | 8 | 8 |
| 2025-09 | 0 | +0.00% | 0 | 0 | 0 | 1 | 22 | 22 |
| 2025-10 | 0 | +0.00% | 1 | 0 | 1 | 1 | 22 | 23 |
| 2025-11 | 0 | +0.00% | 0 | 0 | 0 | 1 | 20 | 20 |
| 2025-12 | 1 | +0.00% | 2 | 0 | 2 | 1 | 20 | 22 |
| 2026-01 | 0 | +0.00% | 0 | 0 | 0 | 2 | 22 | 22 |
| 2026-02 | 0 | +0.00% | 0 | 0 | 0 | 0 | 20 | 20 |
| 2026-03 | 0 | +0.00% | 0 | 0 | 0 | 0 | 22 | 22 |
| 2026-04 | 0 | +0.00% | 0 | 0 | 0 | 1 | 22 | 22 |
| 2026-05 | -43 | -0.21% | 1 | 1 | 2 | 0 | 19 | 21 |
| 2026-06 | 0 | +0.00% | 3 | 0 | 3 | 1 | 19 | 22 |
| 2026-07 | 0 | +0.00% | 0 | 0 | 0 | 1 | 13 | 13 |

**Resumo**: 12 meses · 7 TPs · 229/237 pregões com ciclo preso (96.6%).


---

_Sem novos backtests: só recorte mensal dos eventos já emitidos pelo engine v2/v3. Métricas herdadas dos relatórios anteriores em docs/backtest-b3-report.md e docs/backtest-b3-report-v3.md._