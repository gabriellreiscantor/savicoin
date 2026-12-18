// As quantidades do simulador legado representam margem / preço.
// Na exchange a quantidade já contém a alavancagem.
export function positionUnits(m: any, leverage: number, nativeFallback = false): number {
  const native = m.ciclo_origem === "native" || m.ciclo_origem === "adopt_orphan" ||
    (m.ciclo_origem == null && nativeFallback);
  const units = Number(m.qtd_total) * (native ? 1 : leverage);
  if (!Number.isFinite(units) || units <= 0) throw Error("Quantidade inválida");
  return units;
}

export function floating(m: any, price: number, leverage: number, nativeFallback = false) {
  const avg = Number(m.preco_medio);
  if (![price, avg].every(v => v > 0 && Number.isFinite(v)) ||
      !["long", "short"].includes(m.lado)) throw Error("Posição ou preço inválido");
  return (m.lado === "short" ? -1 : 1) * (price - avg) * positionUnits(m, leverage, nativeFallback);
}

export function blocked(p: any, now = Date.now()) {
  const until = p.pausado_ate ? Date.parse(p.pausado_ate) : 0;
  const loss = Number(p.perda_dia ?? 0), limit = Number(p.perda_maxima_dia_usd ?? 0);
  return !!(p.kill_switch || p.parado || ![loss, limit, until].every(Number.isFinite) ||
    loss < 0 || limit < 0 || (limit > 0 && loss >= limit) || until > now);
}

export function settlement(p: any, net: number, extraFee = 0, now = Date.now()) {
  const loss = Number(p.perda_dia ?? 0) + Math.max(0, -net);
  const pnl = Number(p.lucro_acumulado ?? 0) + net;
  const fees = Number(p.taxas_acumuladas_usd ?? 0) + extraFee;
  if (![loss,pnl,fees].every(Number.isFinite) || extraFee < 0) throw Error("Saldo inválido");
  const cap = Number(p.perda_maxima_dia_usd);
  const pause = cap > 0 && loss >= cap && net < 0;
  return {
    perda_dia: loss, lucro_acumulado: pnl, taxas_acumuladas_usd: fees,
    ...(pause ? { pausado_ate: new Date(Math.max(Date.parse(p.pausado_ate) || 0, now + 86400000)).toISOString() } : {}),
  };
}

// TP do adaptador HL é um gatilho a mercado. Entrada base e saída são taker.
// As taxas de entrada já foram registradas no contador na abertura de cada ordem.
export function simExit(m: any, price: number, leverage: number, fees: {maker:number;taker:number}) {
  const units = positionUnits(m, leverage);
  const open = units * Number(m.preco_medio);
  const layers = (m.grade ?? []).filter((g:any) => g.executado)
    .reduce((s:number, g:any) => s + Number(g.valor_usd) * leverage, 0);
  if (!(layers >= 0 && layers < open)) throw Error("Grade incompatível com a posição");
  const feeIn = (open - layers) * fees.taker + layers * fees.maker;
  const feeOut = units * price * fees.taker;
  return { net: floating(m, price, leverage) - feeIn - feeOut, feeIn, feeOut };
}

// Reserva a grade inteira, inclusive camadas ainda não executadas.
// Não libera margem de ciclos fechados antes do próximo tick.
export function budget(p:any, coins:any[], configs:Map<string,any>, equity:number, native:boolean) {
  let used = 0;
  for (const m of coins) {
    if (!m.ciclo_ativo) continue;
    const lev = Number(configs.get(m.symbol)?.alavancagem);
    if (!(lev >= 1 && Number.isFinite(lev) && Number(m.preco_medio) > 0)) return {free:0};
    used += positionUnits(m,lev,native) * Number(m.preco_medio) / lev;
    for (const g of m.grade ?? []) if (!g.executado) {
      if (!(Number(g.valor_usd) > 0)) return {free:0};
      used += Number(g.valor_usd);
    }
  }
  return { free: Math.max(0, Math.min(Number(p.capital_usd), equity) - used) };
}

export function reserve(b:{free:number}, total:number, lev:number, stopPct:number) {
  if (![b.free,total,lev,stopPct].every(Number.isFinite) || lev < 1 || !(total > 0) ||
    !(stopPct > 0 && stopPct < 100) || total > b.free) return false;
  b.free -= total;
  return true;
}
