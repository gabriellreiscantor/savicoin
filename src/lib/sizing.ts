// Adaptador de sizing por mercado.
//
// Cripto: size é contínuo em USD (notional). montarGrade devolve valores como
// $11.55, $17.32 e o engine trabalha direto com USD.
//
// B3: size é DISCRETO em contratos inteiros. montarGrade devolve "notional
// equivalente" em BRL; aqui a gente arredonda pro número de contratos que
// consome a margem mais próxima do alvo. Isso MUDA a progressão do martingale:
// o mult_volume=1.5 vira aproximação por inteiros (1→2→3→5→7→10 em vez de
// 1→1.5→2.25→3.375...). Documentado no relatório de backtest.
//
// Motor 3 exploratório — não afeta fluxo cripto.

import type { Instrumento } from "./instrumentos";

export type SizedLayer = {
  contratos: number; // 1+ pra B3, ou size contínuo em USD pra cripto
  margem_usada: number; // BRL (B3) ou USD (cripto) efetivamente consumido
  notional_estimado: number; // contratos × preço × valor_por_ponto (B3) ou USD (cripto)
};

/**
 * Traduz um "size alvo" (o que montarGrade devolveria em cripto) pro mercado
 * correto. Pro B3, converte o alvo de margem em contratos inteiros.
 *
 * @param sizeAlvo      cripto: USD notional. B3: BRL de margem que a gente
 *                      GOSTARIA de comprometer nessa camada.
 * @param instrumento   ficha do instrumento (WIN, WDO, ou fake pra cripto).
 * @param precoReferencia usado só pra notional_estimado — pode ser 0 em cripto.
 */
export function sizeParaMercado(
  sizeAlvo: number,
  instrumento: Instrumento,
  precoReferencia: number,
): SizedLayer {
  if (instrumento.mercado === "crypto") {
    return {
      contratos: sizeAlvo,
      margem_usada: sizeAlvo,
      notional_estimado: sizeAlvo,
    };
  }
  // B3: arredonda contratos inteiros. Mínimo = 1 se o alvo for > 0.
  const alvoContratos = sizeAlvo / instrumento.margem_por_lote_estimada;
  const contratos = Math.max(
    sizeAlvo > 0 ? instrumento.tamanho_min_lote : 0,
    Math.round(alvoContratos / instrumento.lote_incremento) * instrumento.lote_incremento,
  );
  return {
    contratos,
    margem_usada: contratos * instrumento.margem_por_lote_estimada,
    notional_estimado: contratos * precoReferencia * instrumento.valor_por_ponto,
  };
}
