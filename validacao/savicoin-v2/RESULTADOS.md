# SaviCoin | Teste de reversão após movimento extremo

**18 de dezembro de 2026 · Resultado inconclusivo · Manter fora de produção**

O resultado acumulado de janeiro de 2025 até 17 de dezembro de 2026 foi de **+4,89% em 60 operações**. O teste reservado teve oito operações, abaixo do mínimo de dez definido antes da apuração. Uma venda de SOL em 5 de fevereiro de 2026 respondeu por mais que todo o ganho desse teste. Retirar essa operação muda o retorno de +1,02% para −1,24%.

A hipótese merece acompanhamento com dados futuros se houver interesse em estudá-la. A amostra atual não demonstra uma vantagem confiável. A estratégia continua separada do motor DCA. Nenhuma conta foi conectada e nenhuma ordem foi enviada.

## O que foi testado

Uma alta ou queda excepcional com volume elevado pode atrair contrapartes suficientes para interromper o movimento. O teste procura uma recuperação dentro da própria vela e mede a continuação dessa recuperação nas 12 horas seguintes. O movimento dos preços é uma aproximação de pressão de compra ou venda. Não há dados de liquidações individuais nesse teste.

No início de cada bloco, o código calcula dois limiares por ativo com as 2.160 horas anteriores. Exige um movimento a partir da abertura pelo menos tão grande quanto o percentil 98 e volume igual ou superior ao percentil 90. Compra após uma excursão dominante de baixa com fechamento nos 40% superiores da vela. Vende a descoberto na situação inversa. As regras completas estão em pesquisa/protocolo.txt.

A simulação espera uma hora inteira depois de a vela fechar. Mantém uma posição de cada vez em BTC, ETH ou SOL, com até 25% do saldo, sem aumentar a posição após perdas. Encerra após 12 horas, sem stop intrahorário. Cada bloco começa com 10.000 USDC virtuais e termina sem posições. O acumulado encadeia os retornos percentuais dos blocos. Não é uma taxa anual.

## Resultados líquidos

| Período UTC | Operações | Base | Estresse | Base sem a melhor operação do período |
|---|---:|---:|---:|---:|
| Seis blocos de 2025 | 33 | +1,16% | +0,51% | −2,46% |
| Reserva de jan–fev de 2026 | 8 | +1,02% | +0,86% | −1,24% |
| Extensão de mar a 17 dez de 2026 | 19 | +2,64% | +2,25% | +0,82% |
| **Período completo** | **60** | **+4,89%** | **+3,65%** | **+1,14%** |

A coluna de exclusão retira o maior retorno individual de cada linha e mantém os demais retornos e sinais. O pior cenário combinado, estresse sem a melhor operação de toda a série, termina em −0,05%. A extensão usa o mesmo simulador, sem ajuste das regras. Ela foi definida após o primeiro hold-out e não substitui esse teste.

| Bloco | Período | Operações | Base | Estresse | Queda máxima no fechamento por hora |
|---|---|---:|---:|---:|---:|
| WF1 | jan–fev/25 | 10 | +2,71% | +2,51% | −3,81% |
| WF2 | mar–abr/25 | 6 | +1,02% | +0,90% | −2,21% |
| WF3 | mai–jun/25 | 3 | +0,81% | +0,75% | −1,50% |
| WF4 | jul–ago/25 | 1 | −0,32% | −0,34% | −1,07% |
| WF5 | set–out/25 | 6 | −3,92% | −4,04% | −4,57% |
| WF6 | nov–dez/25 | 7 | +0,99% | +0,85% | −0,90% |
| Hold-out | jan–fev/26 | 8 | +1,02% | +0,86% | −1,51% |
| E1 | mar–abr/26 | 1 | +0,83% | +0,81% | −0,19% |
| E2 | mai–jun/26 | 2 | −0,10% | −0,14% | −0,53% |
| E3 | jul–ago/26 | 1 | −0,14% | −0,16% | −0,43% |
| E4 | set–out/26 | 2 | +1,12% | +1,08% | −0,80% |
| E5 | 1 nov–17 dez/26 | 13 | +0,91% | +0,65% | −2,42% |

A queda máxima é medida dentro de cada bloco, a partir do pico do patrimônio marcado no fechamento horário. O pior extremo adverso intrahorário em relação ao pico de fechamentos anteriores atingiu −6,89% em WF1. A ordem dos negócios dentro das velas é desconhecida. A coluna de queda usa o cenário base.

## Custos e incerteza

- **Base.** Taxa taker de 0,045% por ponta sobre o preço executado. Acrescentam-se 0,01% de meio spread e 0,03% de deslizamento adverso por ponta. Aproximadamente 0,17% sobre o nocional para uma ida e volta antes do funding.
- **Estresse.** Meio spread de 0,02% e deslizamento de 0,06% por ponta, mantendo a taxa. Custo de ida e volta de aproximadamente 0,25% antes do funding.
- **Funding.** Taxas históricas horárias por ativo. A simulação executa após a liquidação horária e conta os 12 pagamentos posteriores à entrada até a saída inclusive. Funding positivo debita a compra e credita a venda. O valor em USDC usa a abertura do perpétuo como aproximação do oráculo horário. A série não contém o oráculo exato ou o livro de ordens. O spread e o deslizamento são cenários, sem medição das execuções reais. A tarifa de referência não reconstrói a tabela de cada data nem descontos de conta.
- **Conferência do hold-out.** Em USDC, o resultado bruto de 136,52 menos 17,99 de tarifas, 4,00 de spread, 12,00 de deslizamento e 0,56 de funding resulta em 101,98 líquidos com arredondamento apenas no fim.
- **Incerteza.** Uma reamostragem exploratória de 20.000 séries, com reposição dos 12 retornos de blocos, deu percentis de 2,5% a 97,5% entre −6,55% e +14,74% no cenário base. É uma análise de sensibilidade. Há poucos blocos, o último é parcial e a dependência entre regimes pode persistir. Não há ajuste pelas hipóteses já exploradas em outros estudos.
- **Limites.** Sem simulação da fila, de rejeições, falhas de infraestrutura, liquidação exata ou execução parcial. Não há juros sobre o caixa ocioso. Os ativos foram fixados, mas existe viés de seleção. Os períodos deste estudo foram separados para esta hipótese e podem ter sido vistos em trabalhos anteriores. Não são dados futuros inéditos.

## Como reproduzir

Na pasta pesquisa, com Python 3.10 ou mais recente, execute em ordem. O cálculo usa a biblioteca padrão, sem internet ou chaves.

```bash
python3 avaliar.py
python3 avaliar.py --holdout
python3 adicional.py
python3 conferir.py
```

A primeira rodada lê apenas historico.csv.gz. O segundo comando acrescenta reserva.csv.gz. O terceiro inclui extensao.csv.gz com o mesmo cálculo de sinais. O quarto confere quantis, datas, valores, custos, resultados e a concentração de retorno. Os arquivos operacoes.csv e operacoes_extra.csv incluem uma linha por negócio por cenário. Os arquivos blocos e limiares registram as estatísticas e a calibração. O arquivo resumo.csv reúne os retornos compostos. A coluna fim_exclusivo não inclui a data indicada.

## Origem e integridade dos dados

As séries vêm de arquivos públicos de terceiros com dados da Hyperliquid. O manifesto pesquisa/fontes.json contém revisões e hashes. A janela completa inclui 19.344 horas por ativo, das quais 2.160 são de calibração inicial. Não se preenchem lacunas nem se substituem taxas ausentes por zero.

- [Cotações e funding da primeira janela](https://github.com/guibvieira/freqtrade-hyperliquid-data/tree/fd2e97371185ad20cb590dffd13045a4d83aac16/user_data/data/hyperliquid/futures). Para cada ativo, as séries de velas usam as colunas de abertura, máxima, mínima, fechamento e volume. O arquivo legado de funding armazena a taxa na coluna open.
- [Conferência das taxas](https://github.com/molinamanlio/perp-funding-study/tree/43027ae93977c063430f5c9fd2ef140bbfba762e/data/full). As 37.008 observações de funding da primeira janela, incluindo calibração, coincidem com o segundo arquivo quando agrupadas pela hora UTC mais próxima. Dois horários por ativo tiveram mais de dez segundos de atraso. Nenhum caiu nas operações simuladas.
- [Extensão e conferência de preços](https://github.com/Peng1211/freqtrade_hyperliquid_download-data/tree/3cb6b1676f85b35f9ffd444422953d3489413dcb/user_data/data/hyperliquid/futures). A série sobreposta de preços, volumes e funding coincide com a primeira base. A extensão usa a coluna funding_rate e os timestamps horários do coletor. Os arquivos podem compartilhar a mesma fonte primária.
- [Taxas da Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees) e [cálculo do funding](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding).

A comparação com os −12,1% informados na auditoria anterior exigiria exatamente os mesmos dados, intervalos, exposição e motor. Esse resultado anterior não foi reproduzido aqui.
