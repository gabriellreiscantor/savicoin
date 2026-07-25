> ⚠️ **AVISO — MEDIDAS INFLADAS ~3× (bug de exposição no harness).**
> O harness original (`runStratOnBlock`) simulou cada moeda em isolamento com o capital cheio ($500) e o first-order cheio, depois somou os PnLs. Isso multiplicou a exposição efetiva por ~3× (número de moedas). **A ordenação relativa entre variantes permanece válida** (savi1-v3 continua pior que `ai`), **mas as magnitudes absolutas não são confiáveis**. Números corrigidos exigem re-run com `simularSavi1Multi` (harness já corrigido em 24/07).

# SAVI-1 v2 — Validação anti-overfitting

_Gerado por `bun scripts/backtest-validation.ts` · 2026-07-25T17:44:16Z_

## Setup
- Capital $500 · Alavancagem 3x · Hedge=true
- Moedas: BTCUSDT, ETHUSDT, SOLUSDT (universo permitido do savi1-v2)
- FO/moeda: $16.66
- Fricção: taker 0.045% · maker 0.015% · slippage 0.020% · funding 0.010%/8h
- Janelas: **6 blocos de 3 meses** (treino) + **6 meses hold-out** (cofre — usado UMA vez)

## Suite A — Walk-forward (6 blocos de treino)

| Bloco | Range | Estratégia | PnL líq $ | PnL % | EqMin % | DD % | Trades | Sortino | Guard |
|---|---|---|---:|---:|---:|---:|---:|---:|:---:|
| B1 | 2024-08-04→2024-11-02 | ai | 291.73 | +58.35% | 87.5% | 12.5% | 214 | -0.16 | trailing_dd |
| B1 | 2024-08-04→2024-11-02 | savi1-v1 | 192.52 | +38.50% | 84.1% | 15.9% | 29 | 0.95 | trailing_dd |
| B1 | 2024-08-04→2024-11-02 | savi1-v2 | -16.02 | -3.20% | 92.4% | 7.6% | 30 | -0.24 | trailing_dd |
| B2 | 2024-11-02→2025-01-31 | ai | -196.92 | -39.38% | 85.9% | 14.1% | 32 | -0.46 | trailing_dd |
| B2 | 2024-11-02→2025-01-31 | savi1-v1 | -240.24 | -48.05% | 82.7% | 17.3% | 9 | -0.18 | trailing_dd |
| B2 | 2024-11-02→2025-01-31 | savi1-v2 | -230.30 | -46.06% | 85.3% | 14.7% | 5 | -0.46 | trailing_dd |
| B3 | 2025-01-31→2025-05-01 | ai | 284.29 | +56.86% | 85.1% | 14.9% | 280 | -0.13 | trailing_dd |
| B3 | 2025-01-31→2025-05-01 | savi1-v1 | -57.90 | -11.58% | 84.3% | 15.7% | 17 | 1.13 | trailing_dd |
| B3 | 2025-01-31→2025-05-01 | savi1-v2 | -239.36 | -47.87% | 72.4% | 27.6% | 16 | 0.02 | trailing_dd |
| B4 | 2025-05-01→2025-07-30 | ai | -64.91 | -12.98% | 85.5% | 14.5% | 67 | 1.93 | trailing_dd |
| B4 | 2025-05-01→2025-07-30 | savi1-v1 | -154.47 | -30.89% | 84.0% | 16.0% | 9 | -0.82 | trailing_dd |
| B4 | 2025-05-01→2025-07-30 | savi1-v2 | -202.14 | -40.43% | 77.0% | 23.0% | 24 | 0.33 | trailing_dd |
| B5 | 2025-07-30→2025-10-28 | ai | -179.58 | -35.92% | 84.8% | 15.2% | 69 | -0.06 | trailing_dd |
| B5 | 2025-07-30→2025-10-28 | savi1-v1 | -200.49 | -40.10% | 85.1% | 14.9% | 7 | -0.31 | trailing_dd |
| B5 | 2025-07-30→2025-10-28 | savi1-v2 | 40.15 | +8.03% | 85.3% | 14.7% | 33 | -0.06 | trailing_dd |
| B6 | 2025-10-28→2026-01-26 | ai | -125.05 | -25.01% | 85.6% | 14.4% | 87 | -0.63 | trailing_dd |
| B6 | 2025-10-28→2026-01-26 | savi1-v1 | -172.79 | -34.56% | 85.9% | 14.1% | 5 | -0.38 | trailing_dd |
| B6 | 2025-10-28→2026-01-26 | savi1-v2 | -148.11 | -29.62% | 86.9% | 13.1% | 21 | -0.30 | trailing_dd |

**Distribuição por estratégia (6 blocos):**

| Estratégia | PnL% mín | PnL% mediana | PnL% máx | DD% máx | Trades med | Sortino med | Blocos desastre (<-20%) |
|---|---:|---:|---:|---:|---:|---:|---:|
| ai | -39.38% | -12.98% | 58.35% | 15.2% | 87 | -0.13 | 3 |
| savi1-v1 | -48.05% | -30.89% | 38.50% | 17.3% | 9 | -0.18 | 4 |
| savi1-v2 | -47.87% | -29.62% | 8.03% | 27.6% | 24 | -0.06 | 4 |

## Suite B — Platô de parâmetros (bloco B6 · 2025-10-28→2026-01-26)

| Parâmetro | Valor | PnL % | Sortino |
|---|---:|---:|---:|
| mult_volume | 0.9 | +46.61% | 1.64 |
| mult_volume | 1.1 | -29.62% | -0.30 |
| mult_volume | 1.3 | -38.00% | -0.27 |
| desvio_atr_mult | 0.65 | -29.62% | -0.30 |
| desvio_atr_mult | 0.8 | -29.62% | -0.30 |
| desvio_atr_mult | 0.95 | -29.62% | -0.30 |
| trailing_dev_atr_mult | 1 | -29.58% | -0.30 |
| trailing_dev_atr_mult | 1.2 | -29.62% | -0.30 |
| trailing_dev_atr_mult | 1.4 | -31.11% | -0.33 |

**Leitura:** para cada param, o valor central (mult_volume 1.1, desvio_atr_mult 0.8, trailing_dev_atr_mult 1.2) só é aceito se os vizinhos ±20% performam próximo — se só o centro brilha, é sorte estatística.

## Suite C — HOLD-OUT (últimos 6 meses · usado UMA vez)

Range: **2026-01-26→2026-07-25**

| Estratégia | PnL líq $ | PnL % | EqMin % | DD % | Trades | Sortino | Guard |
|---|---:|---:|---:|---:|---:|---:|:---:|
| ai | -331.24 | -66.25% | 79.7% | 20.3% | 56 | -0.30 | trailing_dd |
| savi1-v1 | -283.96 | -56.79% | 82.5% | 17.5% | 4 | -0.16 | trailing_dd |
| savi1-v2 | -352.32 | -70.46% | 69.9% | 30.1% | 6 | -0.36 | trailing_dd |

## Veredito objetivo

- **savi1-v2 tem mediana positiva no walk-forward?** ❌ NÃO (mediana -29.62%)
- **savi1-v2 sem bloco desastre (<-20%)?** ❌ NÃO (4 blocos)
- **savi1-v2 bate a ai na MEDIANA dos blocos?** ❌ NÃO (v2 -29.62% × ai -12.98%)
- **savi1-v2 confirma no hold-out?** ❌ NÃO (v2 -70.46% × ai -66.25%)

**RECOMENDAÇÃO:** ❌ savi1-v2 NÃO passa em pelo menos um critério — manter `ai` como campeã. Revisitar parâmetros na tabela de platô e reconsiderar RSI 25/75 (pode estar bloqueando demais).

---
_Custos aproximados; funding varia por moeda/lado; slippage assume ordens de tamanho pequeno vs book majors HL._