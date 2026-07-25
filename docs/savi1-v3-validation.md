> ⚠️ **AVISO — MEDIDAS INFLADAS ~3× (bug de exposição no harness).**
> O harness original (`runStratOnBlock`) simulou cada moeda em isolamento com o capital cheio ($500) e o first-order cheio, depois somou os PnLs. Isso multiplicou a exposição efetiva por ~3× (número de moedas). **A ordenação relativa entre variantes permanece válida** (savi1-v3 continua pior que `ai`), **mas as magnitudes absolutas não são confiáveis**. Números corrigidos exigem re-run com `simularSavi1Multi` (harness já corrigido em 24/07).

# SAVI-1 v3 — Validação anti-overfitting reforçada

_Gerado por `bun scripts/backtest-savi1-v3.ts` · 2026-07-25T17:55:17Z_

## Setup
- Capital $500 · Alavancagem 3x · Hedge=true
- Moedas: BTCUSDT, ETHUSDT, SOLUSDT · FO/moeda: $16.66
- **v3 diff vs v2:** mult_volume 1.1→**0.9** · RSI 25/75→**30/70** (resto igual: ATR 0.8, trailing ATR 1.2, sl_zona 4.0, universo majors, maker-first)
- Fricção: taker 0.045% · maker 0.015% · slippage 0.020% · funding 0.010%/8h

## Suite A — Walk-forward (6 blocos de treino)

| Bloco | Range | Estratégia | PnL líq $ | PnL % | EqMin % | DD % | Trades | Sortino | Guard |
|---|---|---|---:|---:|---:|---:|---:|---:|:---:|
| B1 | 2024-08-04→2024-11-02 | ai | 291.73 | +58.35% | 87.5% | 12.5% | 214 | -0.16 | trailing_dd |
| B1 | 2024-08-04→2024-11-02 | savi1-v2 | -16.02 | -3.20% | 92.4% | 7.6% | 30 | -0.24 | trailing_dd |
| B1 | 2024-08-04→2024-11-02 | savi1-v3 | 65.86 | +13.17% | 92.1% | 7.9% | 108 | -0.48 | trailing_dd |
| B2 | 2024-11-02→2025-01-31 | ai | -196.92 | -39.38% | 85.9% | 14.1% | 32 | -0.46 | trailing_dd |
| B2 | 2024-11-02→2025-01-31 | savi1-v2 | -230.30 | -46.06% | 85.3% | 14.7% | 5 | -0.46 | trailing_dd |
| B2 | 2024-11-02→2025-01-31 | savi1-v3 | -237.44 | -47.49% | 84.5% | 15.5% | 10 | -0.59 | trailing_dd |
| B3 | 2025-01-31→2025-05-01 | ai | 284.29 | +56.86% | 85.1% | 14.9% | 280 | -0.13 | trailing_dd |
| B3 | 2025-01-31→2025-05-01 | savi1-v2 | -239.36 | -47.87% | 72.4% | 27.6% | 16 | 0.02 | trailing_dd |
| B3 | 2025-01-31→2025-05-01 | savi1-v3 | -193.56 | -38.71% | 80.6% | 19.4% | 40 | -0.33 | trailing_dd |
| B4 | 2025-05-01→2025-07-30 | ai | -64.91 | -12.98% | 85.5% | 14.5% | 67 | 1.93 | trailing_dd |
| B4 | 2025-05-01→2025-07-30 | savi1-v2 | -202.14 | -40.43% | 77.0% | 23.0% | 24 | 0.33 | trailing_dd |
| B4 | 2025-05-01→2025-07-30 | savi1-v3 | -157.01 | -31.40% | 87.4% | 12.6% | 69 | 0.35 | trailing_dd |
| B5 | 2025-07-30→2025-10-28 | ai | -179.58 | -35.92% | 84.8% | 15.2% | 69 | -0.06 | trailing_dd |
| B5 | 2025-07-30→2025-10-28 | savi1-v2 | 40.15 | +8.03% | 85.3% | 14.7% | 33 | -0.06 | trailing_dd |
| B5 | 2025-07-30→2025-10-28 | savi1-v3 | -106.59 | -21.32% | 85.7% | 14.3% | 37 | 1.82 | trailing_dd |
| B6 | 2025-10-28→2026-01-26 | ai | -125.05 | -25.01% | 85.6% | 14.4% | 87 | -0.63 | trailing_dd |
| B6 | 2025-10-28→2026-01-26 | savi1-v2 | -148.11 | -29.62% | 86.9% | 13.1% | 21 | -0.30 | trailing_dd |
| B6 | 2025-10-28→2026-01-26 | savi1-v3 | 143.38 | +28.68% | 86.8% | 13.2% | 115 | -0.91 | trailing_dd |

**Distribuição (6 blocos):**

| Estratégia | PnL% mín | PnL% mediana | PnL% máx | DD% máx | Trades med | Sortino med | Blocos <-20% |
|---|---:|---:|---:|---:|---:|---:|---:|
| ai | -39.38% | -12.98% | 58.35% | 15.2% | 87 | -0.13 | 3 |
| savi1-v2 | -47.87% | -29.62% | 8.03% | 27.6% | 24 | -0.06 | 4 |
| savi1-v3 | -47.49% | -21.32% | 28.68% | 19.4% | 69 | -0.33 | 4 |

## Suite B — Platô mult_volume (bloco B6 · 2025-10-28→2026-01-26)

| mult_volume | PnL % | DD % | Sortino |
|---:|---:|---:|---:|
| 0.8 | +37.30% | 9.3% | 0.07 |
| 0.9 | +28.68% | 13.2% | -0.91 |
| 1 | -34.83% | 13.8% | -0.79 |

**Leitura:** platô válido se os 3 vizinhos (0.8/0.9/1.0) ficam acima de -20% no bloco. Resultado: ❌ apenas o centro brilha — sorte estatística.

## Suite C — HOLD-OUT (últimos 6 meses · usado UMA vez)

Range: **2026-01-26→2026-07-25**

| Estratégia | PnL líq $ | PnL % | EqMin % | DD % | Trades | Sortino | Guard |
|---|---:|---:|---:|---:|---:|---:|:---:|
| ai | -331.24 | -66.25% | 79.7% | 20.3% | 56 | -0.30 | trailing_dd |
| savi1-v2 | -352.32 | -70.46% | 69.9% | 30.1% | 6 | -0.36 | trailing_dd |
| savi1-v3 | -272.00 | -54.40% | 82.6% | 17.4% | 12 | -0.43 | trailing_dd |

## Suite D — Crashes históricos (v3 · trailing_dd 15% × 25%)

| Cenário | trailing_dd | PnL % | DD % | Sobreviveu | Guard |
|---|---:|---:|---:|:---:|:---:|
| COVID Crash — Março 2020 | 15% | -129.18% | 26.6% | ✅ | - |
| COVID Crash — Março 2020 | 25% | -129.18% | 26.6% | ✅ | - |
| China Ban — Maio 2021 | 15% | -30.87% | 6.1% | ✅ | - |
| China Ban — Maio 2021 | 25% | -30.87% | 6.1% | ✅ | - |
| LUNA/UST Collapse — Maio 2022 | 15% | -46.59% | 16.1% | ❌ | trailing_dd |
| LUNA/UST Collapse — Maio 2022 | 25% | -67.83% | 25.0% | ❌ | trailing_dd |
| FTX Collapse — Novembro 2022 | 15% | -19.67% | 15.0% | ✅ | - |
| FTX Collapse — Novembro 2022 | 25% | -19.67% | 15.0% | ✅ | - |
| Flash Crash — Agosto 2024 | 15% | -23.75% | 3.8% | ✅ | - |
| Flash Crash — Agosto 2024 | 25% | -23.75% | 3.8% | ✅ | - |

**Pior caso:** trailing 15% = -129.18% · trailing 25% = -129.18%. Regra: se 25% piorar além de -35%, fica 15%. Resultado: **trailing 25% REPROVADO — manter 15%**.

## Veredito objetivo

- (a) Mediana walk-forward positiva? ❌ (-21.32%)
- (b) Máx 1 bloco < -20%? ❌ (4 blocos)
- (c) Bate a `ai` na MEDIANA E no hold-out? ❌ (mediana v3 -21.32% × ai -12.98% · hold v3 -54.40% × ai -66.25%)
- (d) Platô mult_volume {0.8, 0.9, 1.0}? ❌
- (e) Crashes ok (pior ≥ -35% com trailing 15%)? ❌ (pior -129.18%)

**RECOMENDAÇÃO:** ❌ savi1-v3 REPROVADA em pelo menos um critério — manter `ai` como campeã e voltar à mesa de pesquisa.

---
_Custos aproximados; hold-out usado nesta rodada — considere queimado para futuras iterações._