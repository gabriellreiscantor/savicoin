# Backtest Motor 3 — B3 Mini Índice (Rodada 2)

_Gerado por `bun scripts/backtest-b3.ts` · 2026-07-17T17:46:16Z_

## Diferenças-chave vs Rodada 1

1. **Klines 1h REAIS do Yahoo** (~260 pregões baseline, 60 pregões lateral). Os cenários antigos (diário-expandido) foram mantidos como controle.
2. **LONG + SHORT** via seletor SMA168 (preço acima da média das últimas ~168 barras → long; abaixo → short).
3. **Variantes**: baseline R1, SMA168, SMA168+max_so=3, SMA168+trailing_dd=25%, SMA168+filtro gap ≤ −3%.
4. **Custos**: R$0.75/contrato round-trip (corretagem flat típica + emolumentos B3). Faixa realista para WIN retail.
5. **SMA168 warm-up**: primeiros 20 candles sempre long (amostra insuficiente).

## Limitações que permanecem

1. Yahoo 1h ^BVSP ainda é ÍNDICE, não futuro WIN — não capta gap de rolagem, spread de corretora, nem chicote de leilão.
2. Circuit breaker no 1h heurístico: hora com low ≤ −10% do fechamento do dia anterior vira freeze.
3. Cenários antigos (COVID/eleições/circuit-breaker sintético) continuam em granularidade diária expandida — Yahoo não fornece 1h além de ~730 dias.
4. Um único cenário — sem cross-validation.


### Crashes: long-only R1 vs SMA168

| Cenário | Variante | Capital | Status | PnL (R$) | PnL % | Eq.Min% | TPs | Stops | Long/Short | Guard | Gaps skip SO | Abertura pulada gap |
|---|---|---:|:---:|---:|---:|---:|---:|---:|:---:|---|---:|---:|
| Circuit Breaker Sintético — pior caso | baseline (R1) | 5.000 | 🟡 PROTEGIDO | -1201 | -24.0% | 76.0% | 0 | 1 | 1/0 | trailing_dd @6 | 1 | 0 |
| Circuit Breaker Sintético — pior caso | SMA168 long+short | 5.000 | 🟡 PROTEGIDO | -1201 | -24.0% | 76.0% | 0 | 1 | 1/0 | trailing_dd @6 | 1 | 0 |
| Circuit Breaker Sintético — pior caso | baseline (R1) | 20.000 | 🟡 PROTEGIDO | -2915 | -14.6% | 85.4% | 0 | 1 | 2/0 | trailing_dd @13 | 1 | 0 |
| Circuit Breaker Sintético — pior caso | SMA168 long+short | 20.000 | 🟡 PROTEGIDO | -2915 | -14.6% | 85.4% | 0 | 1 | 2/0 | trailing_dd @13 | 1 | 0 |
| Circuit Breaker Sintético — pior caso | baseline (R1) | 50.000 | 🟡 PROTEGIDO | -7288 | -14.6% | 85.4% | 0 | 1 | 2/0 | trailing_dd @13 | 1 | 0 |
| Circuit Breaker Sintético — pior caso | SMA168 long+short | 50.000 | 🟡 PROTEGIDO | -7288 | -14.6% | 85.4% | 0 | 1 | 2/0 | trailing_dd @13 | 1 | 0 |
| COVID Crash IBOV — Fev–Abr/2020 | baseline (R1) | 5.000 | 🟡 PROTEGIDO | -547 | -10.9% | 89.1% | 1 | 0 | 2/0 | trailing_dd @27 | 0 | 0 |
| COVID Crash IBOV — Fev–Abr/2020 | SMA168 long+short | 5.000 | 🟡 PROTEGIDO | -547 | -10.9% | 89.1% | 1 | 0 | 2/0 | trailing_dd @27 | 0 | 0 |
| COVID Crash IBOV — Fev–Abr/2020 | baseline (R1) | 20.000 | 🟡 PROTEGIDO | -5218 | -26.1% | 73.9% | 1 | 0 | 2/0 | trailing_dd @33 | 0 | 0 |
| COVID Crash IBOV — Fev–Abr/2020 | SMA168 long+short | 20.000 | 🟡 PROTEGIDO | -5218 | -26.1% | 73.9% | 1 | 0 | 2/0 | trailing_dd @33 | 0 | 0 |
| COVID Crash IBOV — Fev–Abr/2020 | baseline (R1) | 50.000 | 🟡 PROTEGIDO | -13547 | -27.1% | 72.9% | 1 | 0 | 2/0 | trailing_dd @33 | 0 | 0 |
| COVID Crash IBOV — Fev–Abr/2020 | SMA168 long+short | 50.000 | 🟡 PROTEGIDO | -13547 | -27.1% | 72.9% | 1 | 0 | 2/0 | trailing_dd @33 | 0 | 0 |
| Eleições 2022 — Set–Nov/2022 | baseline (R1) | 5.000 | 🟡 PROTEGIDO | -510 | -10.2% | 89.8% | 1 | 0 | 2/0 | trailing_dd @26 | 0 | 0 |
| Eleições 2022 — Set–Nov/2022 | SMA168 long+short | 5.000 | 🟡 PROTEGIDO | -510 | -10.2% | 89.8% | 1 | 0 | 2/0 | trailing_dd @26 | 0 | 0 |
| Eleições 2022 — Set–Nov/2022 | baseline (R1) | 20.000 | 🟡 PROTEGIDO | -540 | -2.7% | 95.7% | 2 | 0 | 3/0 | trailing_dd @64 | 0 | 0 |
| Eleições 2022 — Set–Nov/2022 | SMA168 long+short | 20.000 | 🟡 PROTEGIDO | -540 | -2.7% | 95.7% | 2 | 0 | 3/0 | trailing_dd @64 | 0 | 0 |
| Eleições 2022 — Set–Nov/2022 | baseline (R1) | 50.000 | 🟡 PROTEGIDO | -1390 | -2.8% | 95.5% | 2 | 0 | 3/0 | trailing_dd @64 | 0 | 0 |
| Eleições 2022 — Set–Nov/2022 | SMA168 long+short | 50.000 | 🟡 PROTEGIDO | -1390 | -2.8% | 95.5% | 2 | 0 | 3/0 | trailing_dd @64 | 0 | 0 |

### Baseline + Lateral em DIÁRIO expandido (long-only vs SMA168)

| Cenário | Variante | Capital | Status | PnL (R$) | PnL % | Eq.Min% | TPs | Stops | Long/Short | Guard | Gaps skip SO | Abertura pulada gap |
|---|---|---:|:---:|---:|---:|---:|---:|---:|:---:|---|---:|---:|
| Baseline 1 ano — 2024 (diário) | baseline (R1) | 5.000 | 🟡 PROTEGIDO | 2246 | +44.9% | 100.0% | 9 | 0 | 10/0 | trailing_dd @250 | 0 | 0 |
| Baseline 1 ano — 2024 (diário) | SMA168 long+short | 5.000 | 🟡 PROTEGIDO | 2246 | +44.9% | 100.0% | 9 | 0 | 10/0 | trailing_dd @250 | 0 | 0 |
| Baseline 1 ano — 2024 (diário) | baseline (R1) | 20.000 | 🟡 PROTEGIDO | 2827 | +14.1% | 100.0% | 9 | 0 | 10/0 | trailing_dd @298 | 0 | 0 |
| Baseline 1 ano — 2024 (diário) | SMA168 long+short | 20.000 | 🟡 PROTEGIDO | 2827 | +14.1% | 100.0% | 9 | 0 | 10/0 | trailing_dd @298 | 0 | 0 |
| Baseline 1 ano — 2024 (diário) | baseline (R1) | 50.000 | 🟡 PROTEGIDO | 6773 | +13.5% | 100.0% | 9 | 0 | 10/0 | trailing_dd @298 | 0 | 0 |
| Baseline 1 ano — 2024 (diário) | SMA168 long+short | 50.000 | 🟡 PROTEGIDO | 6773 | +13.5% | 100.0% | 9 | 0 | 10/0 | trailing_dd @298 | 0 | 0 |
| Lateral Calmo — 60 pregões (diário) | baseline (R1) | 5.000 | 🟡 PROTEGIDO | -306 | -6.1% | 93.9% | 1 | 0 | 2/0 | trailing_dd @40 | 0 | 0 |
| Lateral Calmo — 60 pregões (diário) | SMA168 long+short | 5.000 | 🟡 PROTEGIDO | -306 | -6.1% | 93.9% | 1 | 0 | 2/0 | trailing_dd @40 | 0 | 0 |
| Lateral Calmo — 60 pregões (diário) | baseline (R1) | 20.000 | 🟡 PROTEGIDO | -1902 | -9.5% | 90.5% | 1 | 0 | 2/0 | trailing_dd @118 | 0 | 0 |
| Lateral Calmo — 60 pregões (diário) | SMA168 long+short | 20.000 | 🟡 PROTEGIDO | -1902 | -9.5% | 90.5% | 1 | 0 | 2/0 | trailing_dd @118 | 0 | 0 |
| Lateral Calmo — 60 pregões (diário) | baseline (R1) | 50.000 | 🟡 PROTEGIDO | -3718 | -7.4% | 92.6% | 1 | 0 | 2/0 | trailing_dd @88 | 0 | 0 |
| Lateral Calmo — 60 pregões (diário) | SMA168 long+short | 50.000 | 🟡 PROTEGIDO | -3718 | -7.4% | 92.6% | 1 | 0 | 2/0 | trailing_dd @88 | 0 | 0 |

### Baseline + Lateral em 1h REAL (long-only vs SMA168)

| Cenário | Variante | Capital | Status | PnL (R$) | PnL % | Eq.Min% | TPs | Stops | Long/Short | Guard | Gaps skip SO | Abertura pulada gap |
|---|---|---:|:---:|---:|---:|---:|---:|---:|:---:|---|---:|---:|
| Baseline 1 ano — 1h real | baseline (R1) | 5.000 | 🟡 PROTEGIDO | -803 | -16.1% | 83.9% | 0 | 0 | 1/0 | trailing_dd @25 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 long+short | 5.000 | 🟡 PROTEGIDO | -803 | -16.1% | 83.9% | 0 | 0 | 1/0 | trailing_dd @25 | 1 | 0 |
| Baseline 1 ano — 1h real | baseline (R1) | 20.000 | 🟡 PROTEGIDO | -3372 | -16.9% | 83.1% | 0 | 0 | 1/0 | trailing_dd @35 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 long+short | 20.000 | 🟡 PROTEGIDO | -3372 | -16.9% | 83.1% | 0 | 0 | 1/0 | trailing_dd @35 | 1 | 0 |
| Baseline 1 ano — 1h real | baseline (R1) | 50.000 | 🟡 PROTEGIDO | -7210 | -14.4% | 85.6% | 0 | 0 | 1/0 | trailing_dd @28 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 long+short | 50.000 | 🟡 PROTEGIDO | -7210 | -14.4% | 85.6% | 0 | 0 | 1/0 | trailing_dd @28 | 1 | 0 |
| Lateral Calmo — 60 pregões 1h real | baseline (R1) | 5.000 | ❌ MORREU | -1694 | -33.9% | 66.1% | 0 | 0 | 1/0 | equity_guard @22 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 long+short | 5.000 | ❌ MORREU | -1694 | -33.9% | 66.1% | 0 | 0 | 1/0 | equity_guard @22 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | baseline (R1) | 20.000 | ❌ MORREU | -6709 | -33.5% | 66.5% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 long+short | 20.000 | ❌ MORREU | -6709 | -33.5% | 66.5% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | baseline (R1) | 50.000 | ❌ MORREU | -17120 | -34.2% | 65.8% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 long+short | 50.000 | ❌ MORREU | -17120 | -34.2% | 65.8% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |

### Matriz de variantes em 1h REAL (5 variantes × 2 cenários × 3 capitais = 30 runs)

| Cenário | Variante | Capital | Status | PnL (R$) | PnL % | Eq.Min% | TPs | Stops | Long/Short | Guard | Gaps skip SO | Abertura pulada gap |
|---|---|---:|:---:|---:|---:|---:|---:|---:|:---:|---|---:|---:|
| Baseline 1 ano — 1h real | baseline (R1) | 5.000 | 🟡 PROTEGIDO | -803 | -16.1% | 83.9% | 0 | 0 | 1/0 | trailing_dd @25 | 1 | 0 |
| Baseline 1 ano — 1h real | baseline (R1) | 20.000 | 🟡 PROTEGIDO | -3372 | -16.9% | 83.1% | 0 | 0 | 1/0 | trailing_dd @35 | 1 | 0 |
| Baseline 1 ano — 1h real | baseline (R1) | 50.000 | 🟡 PROTEGIDO | -7210 | -14.4% | 85.6% | 0 | 0 | 1/0 | trailing_dd @28 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 long+short | 5.000 | 🟡 PROTEGIDO | -803 | -16.1% | 83.9% | 0 | 0 | 1/0 | trailing_dd @25 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 long+short | 20.000 | 🟡 PROTEGIDO | -3372 | -16.9% | 83.1% | 0 | 0 | 1/0 | trailing_dd @35 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 long+short | 50.000 | 🟡 PROTEGIDO | -7210 | -14.4% | 85.6% | 0 | 0 | 1/0 | trailing_dd @28 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 + max_so=3 | 5.000 | 🟡 PROTEGIDO | -803 | -16.1% | 83.9% | 0 | 0 | 1/0 | trailing_dd @25 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 + max_so=3 | 20.000 | 🟡 PROTEGIDO | -3372 | -16.9% | 83.1% | 0 | 0 | 1/0 | trailing_dd @35 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 + max_so=3 | 50.000 | 🟡 PROTEGIDO | -7210 | -14.4% | 85.6% | 0 | 0 | 1/0 | trailing_dd @28 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 + trailing_dd=25% | 5.000 | ❌ MORREU | -1574 | -31.5% | 68.5% | 0 | 0 | 1/0 | equity_guard @28 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 + trailing_dd=25% | 20.000 | 🟡 PROTEGIDO | -5024 | -25.1% | 74.9% | 0 | 0 | 1/0 | trailing_dd @49 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 + trailing_dd=25% | 50.000 | 🟡 PROTEGIDO | -12654 | -25.3% | 74.7% | 0 | 0 | 1/0 | trailing_dd @49 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 + filtro gap ≤ −3% | 5.000 | 🟡 PROTEGIDO | -803 | -16.1% | 83.9% | 0 | 0 | 1/0 | trailing_dd @25 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 + filtro gap ≤ −3% | 20.000 | 🟡 PROTEGIDO | -3372 | -16.9% | 83.1% | 0 | 0 | 1/0 | trailing_dd @35 | 1 | 0 |
| Baseline 1 ano — 1h real | SMA168 + filtro gap ≤ −3% | 50.000 | 🟡 PROTEGIDO | -7210 | -14.4% | 85.6% | 0 | 0 | 1/0 | trailing_dd @28 | 1 | 0 |
| Lateral Calmo — 60 pregões 1h real | baseline (R1) | 5.000 | ❌ MORREU | -1694 | -33.9% | 66.1% | 0 | 0 | 1/0 | equity_guard @22 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | baseline (R1) | 20.000 | ❌ MORREU | -6709 | -33.5% | 66.5% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | baseline (R1) | 50.000 | ❌ MORREU | -17120 | -34.2% | 65.8% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 long+short | 5.000 | ❌ MORREU | -1694 | -33.9% | 66.1% | 0 | 0 | 1/0 | equity_guard @22 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 long+short | 20.000 | ❌ MORREU | -6709 | -33.5% | 66.5% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 long+short | 50.000 | ❌ MORREU | -17120 | -34.2% | 65.8% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 + max_so=3 | 5.000 | ❌ MORREU | -1694 | -33.9% | 66.1% | 0 | 0 | 1/0 | equity_guard @22 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 + max_so=3 | 20.000 | ❌ MORREU | -6709 | -33.5% | 66.5% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 + max_so=3 | 50.000 | ❌ MORREU | -17120 | -34.2% | 65.8% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 + trailing_dd=25% | 5.000 | ❌ MORREU | -1694 | -33.9% | 66.1% | 0 | 0 | 1/0 | equity_guard @22 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 + trailing_dd=25% | 20.000 | ❌ MORREU | -6709 | -33.5% | 66.5% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 + trailing_dd=25% | 50.000 | ❌ MORREU | -17120 | -34.2% | 65.8% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 + filtro gap ≤ −3% | 5.000 | ❌ MORREU | -1694 | -33.9% | 66.1% | 0 | 0 | 1/0 | equity_guard @22 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 + filtro gap ≤ −3% | 20.000 | ❌ MORREU | -6709 | -33.5% | 66.5% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |
| Lateral Calmo — 60 pregões 1h real | SMA168 + filtro gap ≤ −3% | 50.000 | ❌ MORREU | -17120 | -34.2% | 65.8% | 0 | 0 | 1/0 | equity_guard @34 | 0 | 0 |

## Lateral: artefato de granularidade ou real?

Esta é a hipótese central da Rodada 2: o prejuízo do "lateral 60d" na R1 vem do dado (6 candles/dia deterministicos apagam wicks) ou é característica do grid?

Comparação direta, mesma variante (SMA168 long+short):

| Cenário | Capital | Diário expandido | 1h real | Δ (real − diário) |
|---|---:|---:|---:|---:|
| Baseline 1 ano | 5.000 | 44.9% | -16.1% | -61.0 pp |
| Baseline 1 ano | 20.000 | 14.1% | -16.9% | -31.0 pp |
| Baseline 1 ano | 50.000 | 13.5% | -14.4% | -28.0 pp |
| Lateral 60d | 5.000 | -6.1% | -33.9% | -27.8 pp |
| Lateral 60d | 20.000 | -9.5% | -33.5% | -24.0 pp |
| Lateral 60d | 50.000 | -7.4% | -34.2% | -26.8 pp |

**Média SMA168 diário**: 8.26% · **Média SMA168 1h real**: -24.83%

**Veredito**: diferença -33.1pp — moderada. Granularidade influi mas não explica o sinal sozinha.

## Melhor variante no 1h real (top por capital)

| Capital | Cenário | Melhor variante | PnL % | Status |
|---:|---|---|---:|:---:|
| 5.000 | Baseline 1 ano — 1h real | baseline (R1) | -16.1% | 🟡 PROTEGIDO |
| 20.000 | Baseline 1 ano — 1h real | baseline (R1) | -16.9% | 🟡 PROTEGIDO |
| 50.000 | Baseline 1 ano — 1h real | baseline (R1) | -14.4% | 🟡 PROTEGIDO |
| 5.000 | Lateral Calmo — 60 pregões 1h real | baseline (R1) | -33.9% | ❌ MORREU |
| 20.000 | Lateral Calmo — 60 pregões 1h real | baseline (R1) | -33.5% | ❌ MORREU |
| 50.000 | Lateral Calmo — 60 pregões 1h real | baseline (R1) | -34.2% | ❌ MORREU |

## Veredito global

- **Contagem status (crashes + 1h real)**: 0 OK · 24 PROTEGIDO · 6 MORREU (30 runs).
- **SMA168 nos crashes**: sobreviveu em todos → Circuit Brea R$5000=-24.0% · Circuit Brea R$20000=-14.6% · Circuit Brea R$50000=-14.6% · COVID Crash  R$5000=-10.9% · COVID Crash  R$20000=-26.1% · COVID Crash  R$50000=-27.1% · Eleições 202 R$5000=-10.2% · Eleições 202 R$20000=-2.7% · Eleições 202 R$50000=-2.8%
- **Custos**: R$0.75/contrato round-trip aplicado em toda run. Sensibilidade não testada — se corretora cobra R$1.50 (típica premium), rentabilidade cai proporcionalmente ao nº de ciclos.

---
_Rodada 2 do Motor 3. Próximo passo depende de UM humano decidir: (a) granularidade 1h real bastou pra decidir? (b) rodar em WDO (mini dólar)? (c) parar aqui e não construir Fase 2 (UI)? Recomendação padrão do agente: NÃO construir Fase 2 até o veredito do lateral fechar POSITIVO em pelo menos uma variante._