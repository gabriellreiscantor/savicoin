# Backtest SAVI-1 vs AI

_Gerado por `bun scripts/backtest-savi1.ts` · 2026-07-25T17:33:10Z_

## Setup

- Capital: **$500** · Alavancagem: **3x** · Hedge: **true**
- Moedas (3): ADAUSDT, DOGEUSDT, XRPUSDT · First order/lado: **$16.66**
- Guards: equity_guard 70% · trailing_dd 15% · perda_max_dia 7%
- Estratégias:
  - **ai** — camadas 5, mult_volume 1.5, mult_desvio 1.5, desvio 1.5%, TP 1.5%
  - **savi1** — camadas 6, mult_volume 1.4, mult_desvio 1.2, desvio 1.0%, TP 1.0%, trailing 0.4%, RSI 32/68, sl_zona 4.0%

## Suite 1 — Comparativo ai × savi1 (7 cenários)

| Cenário | Estratégia | Status | PnL ($) | PnL % | EqMin% | TPs | TPs-Trail | Extra $ (trail vs fixo) | SL-Zona | RSI-blk | Guard |
|---|---|:---:|---:|---:|---:|---:|---:|---:|---:|---:|:---:|
| COVID Crash — Março 2020 | ai (campeã) | ❌ MORREU | -176.16 | -35.23% | 64.8% | 30 | 0 | $0.00 | 0 | 0 | equity_guard |
| COVID Crash — Março 2020 | savi1 (nova) | ❌ MORREU | -167.92 | -33.58% | 66.4% | 0 | 0 | $0.00 | 9 | 114 | equity_guard |
| LUNA/UST Collapse — Maio 2022 | ai (campeã) | ✅ OK | -36.59 | -7.32% | 89.4% | 84 | 0 | $0.00 | 0 | 0 | - |
| LUNA/UST Collapse — Maio 2022 | savi1 (nova) | 🟡 PROTEGIDO | -86.51 | -17.30% | 82.7% | 0 | 0 | $0.00 | 0 | 150 | trailing_dd |
| FTX Collapse — Novembro 2022 | ai (campeã) | ❌ MORREU | -167.79 | -33.56% | 66.4% | 27 | 0 | $0.00 | 0 | 0 | equity_guard |
| FTX Collapse — Novembro 2022 | savi1 (nova) | ❌ MORREU | -166.06 | -33.21% | 66.8% | 0 | 0 | $0.00 | 3 | 105 | equity_guard |
| Flash Crash — Agosto 2024 | ai (campeã) | ✅ OK | -43.80 | -8.76% | 86.2% | 45 | 0 | $0.00 | 0 | 0 | - |
| Flash Crash — Agosto 2024 | savi1 (nova) | 🟡 PROTEGIDO | -69.35 | -13.87% | 86.1% | 6 | 6 | $7.10 | 0 | 171 | trailing_dd |
| Chicote Brutal — Cenário sintético | ai (campeã) | ❌ MORREU | -157.65 | -31.53% | 68.5% | 30 | 0 | $0.00 | 0 | 0 | equity_guard |
| Chicote Brutal — Cenário sintético | savi1 (nova) | ❌ MORREU | -166.35 | -33.27% | 66.7% | 0 | 0 | $0.00 | 3 | 108 | equity_guard |
| Baseline 24d (±3%) | ai (campeã) | ✅ OK | 2545.06 | +509.01% | 100.0% | 582 | 0 | $0.00 | 0 | 0 | - |
| Baseline 24d (±3%) | savi1 (nova) | ✅ OK | 0.00 | +0.00% | 100.0% | 0 | 0 | $0.00 | 0 | 3456 | - |
| Lateral 15d (±1%) | ai (campeã) | ✅ OK | 2.72 | +0.54% | 100.0% | 3 | 0 | $0.00 | 0 | 0 | - |
| Lateral 15d (±1%) | savi1 (nova) | ✅ OK | 0.00 | +0.00% | 100.0% | 0 | 0 | $0.00 | 0 | 2160 | - |

**Sumário Suite 1:**
- Soma PnL (7 cenários): **ai = $1965.80** · **savi1 = $-656.18** · Δ = -2621.98
- Mortes (❌): ai = 3 · savi1 = 3
- Bloco 1 (trailing) — saídas melhoradas: **6** · $ extra vs TP fixo: **$7.10**

## Suite 2 — Ablação (baseline + FTX)

| Cenário | Variante | Status | PnL% | Guard | TPs | Trail | SL-Zona | RSI-blk |
|---|---|:---:|---:|:---:|---:|---:|---:|---:|
| Baseline 24d (±3%) | savi1 (todos os blocos) | ✅ OK | +0.00% | - | 0 | 0 | 0 | 3456 |
| Baseline 24d (±3%) | só trailing | ✅ OK | +268.54% | - | 237 | 237 | 0 | 0 |
| Baseline 24d (±3%) | só RSI | ✅ OK | +0.00% | - | 0 | 0 | 0 | 3456 |
| Baseline 24d (±3%) | só sl_zona | ✅ OK | +758.02% | - | 822 | 0 | 0 | 0 |
| Baseline 24d (±3%) | nenhum (baseline savi1) | ✅ OK | +758.02% | - | 822 | 0 | 0 | 0 |
| FTX Collapse — Novembro 2022 | savi1 (todos os blocos) | ❌ MORREU | -33.21% | equity_guard | 0 | 0 | 3 | 105 |
| FTX Collapse — Novembro 2022 | só trailing | 🟡 PROTEGIDO | -23.72% | trailing_dd | 3 | 3 | 0 | 0 |
| FTX Collapse — Novembro 2022 | só RSI | ❌ MORREU | -30.35% | equity_guard | 0 | 0 | 0 | 105 |
| FTX Collapse — Novembro 2022 | só sl_zona | 🟡 PROTEGIDO | -21.92% | trailing_dd | 18 | 0 | 0 | 0 |
| FTX Collapse — Novembro 2022 | nenhum (baseline savi1) | 🟡 PROTEGIDO | -21.92% | trailing_dd | 18 | 0 | 0 | 0 |

## Suite 3 — Regressão (flags OFF ⇒ código morto)

Rodei `ai` sem flags duas vezes em 3 cenários. Se o engine novo não introduziu drift, os pares batem byte-a-byte.

**Resultado: ✅ ZERO DRIFT — pares idênticos**


## Veredito

- **savi1 sobrevive nos 5 crashes?** ❌ NÃO
- **savi1 bate o PnL da ai no agregado?** ❌ NÃO (Δ = -2621.98)

**RECOMENDAÇÃO:** NÃO promover — savi1 não passa no critério de sobrevivência. Investigar cenário fatal antes de qualquer duelo ao vivo.

---
_Nenhum portfólio real foi criado nesta rodada. Migração 20260725-* liberou os campos opcionais em config_estrategias sem afetar estratégias existentes (flags default OFF)._