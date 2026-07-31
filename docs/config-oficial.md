# CONFIG OFICIAL DO PROJETO — SaviCoin

Definida em 31/07/2026, após o duelo A/B entre os braços de 3 e 4 moedas.
Vencedor: **SAVI $500 3-MOEDAS (XRP/DOGE/ADA)**, +3,2% no período.
O braço de 4 moedas (idêntico, apenas com SOL adicionado) fechou negativo,
com um stop de **-$18,37 em ADAUSDT (short, 30/07 14:32 UTC)**.

| Parâmetro        | Valor oficial                    |
|------------------|----------------------------------|
| Estratégia       | `ai`                             |
| Alavancagem      | 3x                               |
| Modo             | Moderado (`medio`)               |
| Moedas           | XRP, DOGE, ADA — **SOL fora**    |
| Hedge            | Não (Hyperliquid é netted/one-way) |
| MAX_SO           | 5                                |
| Stop loss        | 6%                               |
| Trailing DD      | 15%                              |
| Equity guard     | 70% do capital                   |
| Perda máx./dia   | 6,5% do capital                  |

Qualquer portfólio novo criado para produção deve nascer com esses valores.
Desvios só para experimentos rotulados como LAB, e nunca em mainnet.
