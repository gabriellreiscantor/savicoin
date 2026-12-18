# Validação do SaviCoin V2

**Somente homologação.** A execução em mainnet está bloqueada por padrão. Com essa trava, a função também deixa de gerenciar posições reais existentes. Não implante sobre uma carteira em operação.

A função em `supabase/functions/engine-tick` usa uma biblioteca própria. As demais funções mantêm os módulos anteriores de `_shared`.

- A ordem inicial exige que o adaptador receba confirmação da solicitação de margem isolada.
- O ticker lê preço e funding separadamente. Uma taxa indisponível vira `null`. Com o filtro de funding ligado, isso bloqueia novas entradas e preserva as verificações de saída.
- Os testes cobrem também taxas simuladas, reserva de margem para a grade completa, limites de perda, alavancagem, fechamento parcial e falhas de leitura.
- O motor continua usando DCA. A contabilização integral do funding no dry-run DCA, as gravações transacionais e os testes de integração com Supabase e Hyperliquid continuam pendentes.

## Como conferir

Com Node.js 24, execute na raiz do repositório. O teste substitui o cliente de banco, a rede e a assinatura por respostas locais.

```bash
node --test validacao/savicoin-v2/testes.mjs
```

O [estudo histórico](RESULTADOS.md) avalia uma hipótese de reversão em separado. Ela não foi incorporada ao robô. A amostra de oito operações no hold-out ficou abaixo do mínimo de dez definido no [protocolo](pesquisa/protocolo.txt).

Para reproduzir os resultados, use Python 3.10 ou superior na raiz do repositório. Os três conjuntos de dados compactados, as [fontes e hashes](pesquisa/fontes.json) e as saídas em CSV ficam na pasta de pesquisa. Os scripts regeneram os CSVs localmente.

```bash
cd validacao/savicoin-v2/pesquisa
python3 avaliar.py
python3 avaliar.py --holdout
python3 adicional.py
python3 conferir.py
```

O [simulador HTML](Simulador.html) é uma demonstração simplificada de DCA. Abra o arquivo localmente. A consulta de preços públicos é opcional. Ele não solicita credenciais nem envia ordens.
