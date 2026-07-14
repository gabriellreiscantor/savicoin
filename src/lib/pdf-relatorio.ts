// Gerador de PDF completo do relatório — com análise de causa.
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { formatUsd } from "@/lib/modos";

type Rec = { level: "critico" | "atencao" | "otimizar" | "ok"; texto: string };

export type PdfInput = {
  global: {
    total: number; wins: number; losses: number; winRate: number;
    grossWin: number; grossLoss: number; profitFactor: number;
    dailyAvg: number; proj30: number; proj365: number;
  };
  perPortfolio: Array<{
    p: any;
    total: number; wins: number; losses: number; winRate: number; pf: number;
    grossW: number; grossL: number; util: number; dailyAvg: number;
    roi: number; roiAnual: number; abertas: number; pausadas: number;
    moedas: number; recs: Rec[];
    ajustado: number; realizado: number; dias: number;
    unrealized?: number; pnlTotal?: number;
    openLegs?: Array<{ symbol: string; lado: string | null; avg: number; qty: number; price: number | null; alav: number; pnl: number; so_usadas: number }>;
  }>;

  statsPorEstrategia: Array<{
    key: string; label: string; pnl: number; winRate: number; 
    expectancy: number; avgRisk: number; ciclos: number;
  }>;
  ordens: Array<{ id: string; portfolio_id: string; pnl_usd: number | null; created_at: string; tipo: string; symbol: string }>;
  estados: Array<{ portfolio_id: string; symbol: string; pausada: boolean; erro: string | null; ciclo_ativo: boolean }>;
  cfgs: Record<string, any[]>;
};

const fmt = (n: number) => (n >= 0 ? "+" : "") + formatUsd(n);
const pct = (n: number) => `${n.toFixed(1)}%`;
const pf = (n: number) => (n === Infinity ? "∞" : n.toFixed(2));
const dateBR = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });

type Ord = PdfInput["ordens"][number];

// Analisa um conjunto de ordens fechadas e retorna diagnóstico completo.
function analisar(closed: Ord[]) {
  const wins = closed.filter((o) => Number(o.pnl_usd) > 0);
  const losses = closed.filter((o) => Number(o.pnl_usd) < 0);
  const grossW = wins.reduce((a, o) => a + Number(o.pnl_usd), 0);
  const grossL = Math.abs(losses.reduce((a, o) => a + Number(o.pnl_usd), 0));
  const avgWin = wins.length ? grossW / wins.length : 0;
  const avgLoss = losses.length ? grossL / losses.length : 0;
  const winRate = closed.length ? wins.length / closed.length : 0;
  // Expectativa = (WR × avgWin) − (LR × avgLoss). É o "lucro esperado por operação".
  const expectancy = winRate * avgWin - (1 - winRate) * avgLoss;
  const payoff = avgLoss > 0 ? avgWin / avgLoss : avgWin > 0 ? Infinity : 0;

  const tps = closed.filter((o) => o.tipo === "tp");
  const stops = closed.filter((o) => o.tipo === "stop");
  const pnlTps = tps.reduce((a, o) => a + Number(o.pnl_usd), 0);
  const pnlStops = stops.reduce((a, o) => a + Number(o.pnl_usd), 0);

  // Por symbol
  const bySymbol = new Map<string, { total: number; wins: number; losses: number; pnl: number }>();
  for (const o of closed) {
    const acc = bySymbol.get(o.symbol) ?? { total: 0, wins: 0, losses: 0, pnl: 0 };
    acc.total++;
    if (Number(o.pnl_usd) > 0) acc.wins++;
    else if (Number(o.pnl_usd) < 0) acc.losses++;
    acc.pnl += Number(o.pnl_usd);
    bySymbol.set(o.symbol, acc);
  }
  const perSymbol = [...bySymbol.entries()]
    .map(([symbol, v]) => ({ symbol, ...v, wr: v.total ? (v.wins / v.total) * 100 : 0 }))
    .sort((a, b) => b.pnl - a.pnl);

  const winners = perSymbol.filter((s) => s.pnl > 0);
  const losers = perSymbol.filter((s) => s.pnl < 0);

  // Maior perda / maior ganho individual
  const biggestWin = wins.reduce((a, o) => (Number(o.pnl_usd) > Number(a?.pnl_usd ?? -Infinity) ? o : a), null as Ord | null);
  const biggestLoss = losses.reduce((a, o) => (Number(o.pnl_usd) < Number(a?.pnl_usd ?? Infinity) ? o : a), null as Ord | null);

  // Streaks
  const sorted = [...closed].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  let curStreak = 0, curSign = 0, maxWinStreak = 0, maxLossStreak = 0;
  for (const o of sorted) {
    const sign = Number(o.pnl_usd) > 0 ? 1 : Number(o.pnl_usd) < 0 ? -1 : 0;
    if (sign === 0) continue;
    if (sign === curSign) curStreak++;
    else { curSign = sign; curStreak = 1; }
    if (sign > 0) maxWinStreak = Math.max(maxWinStreak, curStreak);
    else maxLossStreak = Math.max(maxLossStreak, curStreak);
  }

  return {
    wins: wins.length, losses: losses.length, grossW, grossL,
    avgWin, avgLoss, winRate: winRate * 100, expectancy, payoff,
    tps: tps.length, stops: stops.length, pnlTps, pnlStops,
    perSymbol, winners, losers, biggestWin, biggestLoss,
    maxWinStreak, maxLossStreak,
  };
}

// Diagnóstico em texto: por que ganha, por que perde, o que fazer.
function diagnostico(a: ReturnType<typeof analisar>): { porqueGanha: string[]; porquePerde: string[]; acoes: string[] } {
  const porqueGanha: string[] = [];
  const porquePerde: string[] = [];
  const acoes: string[] = [];

  const totalPnl = a.grossW - a.grossL;

  if (a.wins + a.losses < 5) {
    porqueGanha.push("Amostra ainda pequena (menos de 5 operações fechadas). Os números abaixo têm baixa confiança estatística — deixe rodar mais antes de tirar conclusões.");
    return { porqueGanha, porquePerde, acoes };
  }

  // Por que ganha
  if (a.winRate >= 60) porqueGanha.push(`Alta taxa de acerto (${a.winRate.toFixed(0)}%): a estratégia acerta a direção com frequência — típico de grade DCA em mercado lateral/tendência favorável.`);
  if (a.payoff >= 1) porqueGanha.push(`Payoff ${a.payoff === Infinity ? "∞" : a.payoff.toFixed(2)}: ganho médio (${formatUsd(a.avgWin)}) ≥ perda média (${formatUsd(a.avgLoss)}). Cada acerto compensa uma perda inteira.`);
  if (a.expectancy > 0) porqueGanha.push(`Expectativa +${formatUsd(a.expectancy)} por operação: matematicamente, o sistema tem edge — quanto mais operar, mais tende a lucrar.`);
  if (a.winners.length > 0) {
    const top = a.winners.slice(0, 3).map((s) => `${s.symbol} (${fmt(s.pnl)})`).join(", ");
    porqueGanha.push(`Moedas puxando o resultado: ${top}.`);
  }
  if (a.tps > a.stops * 2 && a.tps > 0) porqueGanha.push(`${a.tps} TPs vs ${a.stops} Stops: a maioria dos ciclos fecha no take-profit antes do SL bater — sinal de que a grade está absorvendo bem os drawdowns.`);
  if (porqueGanha.length === 0 && totalPnl > 0) porqueGanha.push("Resultado positivo, mas sem uma causa dominante — combinação equilibrada de acertos e gestão de risco.");

  // Por que perde
  if (a.winRate < 50 && a.wins + a.losses >= 5) porquePerde.push(`Taxa de acerto baixa (${a.winRate.toFixed(0)}%): mais de metade das operações fecham no vermelho. Provável causa: TP muito ambicioso ou entrar contra tendência.`);
  if (a.payoff < 1 && a.avgLoss > 0) porquePerde.push(`Payoff ${a.payoff.toFixed(2)}: perda média (${formatUsd(a.avgLoss)}) maior que ganho médio (${formatUsd(a.avgWin)}). Um único stop apaga vários TPs.`);
  if (a.expectancy < 0) porquePerde.push(`Expectativa ${formatUsd(a.expectancy)} por operação: matematicamente o sistema está perdendo edge. Continuar operando piora o resultado.`);
  if (a.losers.length > 0 && a.grossL > 0) {
    const top = a.losers.slice(0, 3).map((s) => `${s.symbol} (${fmt(s.pnl)})`).join(", ");
    porquePerde.push(`Moedas puxando pra baixo: ${top}.`);
  }
  if (a.biggestLoss && a.grossL > 0 && Math.abs(Number(a.biggestLoss.pnl_usd)) > a.grossL * 0.4) {
    porquePerde.push(`Uma única perda em ${a.biggestLoss.symbol} (${formatUsd(Number(a.biggestLoss.pnl_usd))}) representa ${((Math.abs(Number(a.biggestLoss.pnl_usd)) / a.grossL) * 100).toFixed(0)}% da perda total — o stop dessa moeda está grande demais em relação às outras.`);
  }
  if (a.maxLossStreak >= 3) porquePerde.push(`Sequência de ${a.maxLossStreak} perdas seguidas em algum momento: mercado entrou em regime desfavorável (tendência forte contra ou volatilidade que excede a grade).`);
  if (a.stops > a.tps && a.stops > 0) porquePerde.push(`${a.stops} Stops vs ${a.tps} TPs: a grade está sendo estourada antes do TP. Camadas insuficientes, desvio pequeno, ou SL apertado demais.`);
  if (porquePerde.length === 0 && totalPnl < 0) porquePerde.push("Prejuízo pequeno e disperso — provavelmente taxas e slippage comendo a margem. Verifique se está em modo real com fees corretas.");

  // Ações
  if (a.payoff < 1 && a.wins + a.losses >= 5) acoes.push("Aumente o TP ou reduza o SL: o payoff atual não sustenta a estratégia mesmo com WR alto.");
  if (a.winRate < 50) acoes.push("Ative filtro de tendência ou reduza número de camadas — está entrando muito contra o movimento.");
  if (a.losers.length > 0 && a.losers[a.losers.length - 1]) {
    const worst = a.losers[a.losers.length - 1];
    acoes.push(`Pause temporariamente ${worst.symbol} ou reduza first_order dessa moeda.`);
  }
  if (a.winners.length > 0) {
    const best = a.winners[0];
    acoes.push(`${best.symbol} está performando bem (${fmt(best.pnl)}) — considere aumentar first_order dela.`);
  }
  if (a.tps + a.stops === 0) acoes.push("Nenhum ciclo fechou ainda. Aguarde acumular histórico antes de ajustar.");

  return { porqueGanha, porquePerde, acoes };
}

export function gerarPdfRelatorio(input: PdfInput) {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 40;
  let y = M;

  const now = new Date();
  const stamp = now.toLocaleString("pt-BR");

  // Cabeçalho
  doc.setFillColor(20, 20, 30);
  doc.rect(0, 0, W, 70, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.text("Relatório de Portfólios", M, 32);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(`Gerado em ${stamp}`, M, 52);
  y = 90;

  const ensureSpace = (need: number) => {
    if (y + need > H - 40) { doc.addPage(); y = M; }
  };

  const heading = (txt: string, size = 14) => {
    ensureSpace(size + 10);
    doc.setTextColor(20, 20, 30);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(size);
    doc.text(txt, M, y);
    y += size - 2;
  };

  const paragraph = (txt: string, color: [number, number, number] = [60, 60, 70]) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(txt, W - 2 * M);
    ensureSpace(lines.length * 12 + 4);
    doc.text(lines, M, y + 10);
    y += lines.length * 12 + 4;
  };

  const bulletList = (items: string[], color: [number, number, number]) => {
    for (const it of items) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.5);
      doc.setTextColor(...color);
      const lines = doc.splitTextToSize("• " + it, W - 2 * M - 10);
      ensureSpace(lines.length * 12 + 4);
      doc.text(lines, M + 6, y + 10);
      y += lines.length * 12 + 3;
    }
    y += 4;
  };

  // ========== 1. PANORAMA GERAL ==========
  heading("1. Panorama Geral");
  y += 4;

  const g = input.global;
  autoTable(doc, {
    startY: y + 4,
    theme: "grid",
    styles: { fontSize: 9, cellPadding: 6 },
    headStyles: { fillColor: [40, 40, 55], textColor: 255 },
    head: [["Métrica", "Valor", "Métrica", "Valor"]],
    body: [
      ["Operações fechadas", String(g.total), "Taxa de acerto", pct(g.winRate)],
      ["Vitórias / Derrotas", `${g.wins} / ${g.losses}`, "Profit factor", pf(g.profitFactor)],
      ["Ganho bruto", formatUsd(g.grossWin), "Perda bruta", formatUsd(g.grossLoss)],
      ["Média diária (7d)", fmt(g.dailyAvg), "Projeção 30 dias", fmt(g.proj30)],
      ["Projeção 12 meses", fmt(g.proj365), "", ""],
    ],
  });
  y = (doc as any).lastAutoTable.finalY + 10;

  // Diagnóstico global
  const allClosed = input.ordens.filter((o) => o.pnl_usd != null && (o.tipo === "tp" || o.tipo === "stop"));
  const anaG = analisar(allClosed);
  const diagG = diagnostico(anaG);

  heading("Diagnóstico Global", 12);
  y += 6;

  autoTable(doc, {
    startY: y,
    theme: "grid",
    styles: { fontSize: 9, cellPadding: 5 },
    headStyles: { fillColor: [55, 55, 75], textColor: 255 },
    head: [["Indicador", "Valor", "Leitura"]],
    body: [
      ["Ganho médio por acerto", formatUsd(anaG.avgWin), anaG.avgWin > 0 ? "quanto entra em cada TP" : "sem acertos"],
      ["Perda média por derrota", formatUsd(anaG.avgLoss), anaG.avgLoss > 0 ? "quanto sai em cada stop" : "sem stops"],
      ["Payoff (ganho/perda média)", pf(anaG.payoff), anaG.payoff >= 1 ? "acerto cobre uma derrota" : "acerto não cobre derrota"],
      ["Expectativa por operação", fmt(anaG.expectancy), anaG.expectancy > 0 ? "sistema com edge positivo" : "sistema no vermelho matemático"],
      ["Fechados no TP / no Stop", `${anaG.tps} / ${anaG.stops}`, anaG.tps > anaG.stops ? "grade absorvendo bem" : "grade sendo estourada"],
      ["Maior sequência de ganhos", String(anaG.maxWinStreak), ""],
      ["Maior sequência de perdas", String(anaG.maxLossStreak), anaG.maxLossStreak >= 4 ? "regime adverso" : "normal"],
    ],
  });
  y = (doc as any).lastAutoTable.finalY + 10;

  if (diagG.porqueGanha.length > 0) {
    heading("Por que está ganhando", 11);
    y += 4;
    bulletList(diagG.porqueGanha, [30, 110, 60]);
  }
  if (diagG.porquePerde.length > 0) {
    heading("Por que está perdendo", 11);
    y += 4;
    bulletList(diagG.porquePerde, [170, 40, 40]);
  }
  if (diagG.acoes.length > 0) {
    heading("Ações sugeridas", 11);
    y += 4;
    bulletList(diagG.acoes, [140, 100, 20]);
  }

  // Melhores e piores moedas (global)
  if (anaG.perSymbol.length > 0) {
    ensureSpace(80);
    heading("Ranking de moedas (global)", 12);
    y += 4;
    autoTable(doc, {
      startY: y,
      theme: "striped",
      styles: { fontSize: 8.5, cellPadding: 4 },
      headStyles: { fillColor: [55, 55, 75], textColor: 255 },
      head: [["#", "Symbol", "Ops", "W/L", "WR", "PnL"]],
      body: anaG.perSymbol.map((s, i) => [
        String(i + 1),
        s.symbol,
        String(s.total),
        `${s.wins}/${s.losses}`,
        pct(s.wr),
        fmt(s.pnl),
      ]),
      didParseCell: (data) => {
        if (data.section === "body" && data.column.index === 5) {
          const row = anaG.perSymbol[data.row.index];
          data.cell.styles.textColor = row.pnl > 0 ? [30, 110, 60] : row.pnl < 0 ? [170, 40, 40] : [80, 80, 80];
          data.cell.styles.fontStyle = "bold";
        }
      },
    });
    y = (doc as any).lastAutoTable.finalY + 14;
  }

  // ========== 2. POR PORTFÓLIO ==========
  doc.addPage(); y = M;
  // ========== RANKING POR ESTRATÉGIA ==========
  ensureSpace(80);
  heading("Ranking por Estratégia", 14);
  y += 6;
  autoTable(doc, {
    startY: y,
    theme: "grid",
    styles: { fontSize: 9, cellPadding: 5 },
    headStyles: { fillColor: [40, 40, 55], textColor: 255 },
    head: [["Estratégia", "PnL Total", "Win Rate", "Expectativa", "Risco Médio", "Ciclos"]],
    body: input.statsPorEstrategia.map(s => [
      s.label,
      fmt(s.pnl),
      pct(s.winRate),
      fmt(s.expectancy),
      pct(s.avgRisk),
      String(s.ciclos)
    ]),
    didParseCell: (data) => {
      if (data.section === "body") {
        if (data.column.index === 1 || data.column.index === 3) {
          const val = data.column.index === 1 ? input.statsPorEstrategia[data.row.index].pnl : input.statsPorEstrategia[data.row.index].expectancy;
          data.cell.styles.textColor = val >= 0 ? [30, 110, 60] : [170, 40, 40];
        }
      }
    }
  });
  y = (doc as any).lastAutoTable.finalY + 20;

  // ========== RANKING POR PORTFÓLIO (AJUSTADO) ==========
  ensureSpace(80);
  heading("Ranking: Retorno Ajustado ao Risco", 14);
  paragraph("Ordenado pelo índice: PnL ÷ % de Risco (Pior Caso). Mostra a eficiência de lucro por cada 1% de capital em risco.");
  y += 4;
  autoTable(doc, {
    startY: y,
    theme: "grid",
    styles: { fontSize: 9, cellPadding: 5 },
    headStyles: { fillColor: [40, 40, 55], textColor: 255 },
    head: [["Portfólio", "Índice Ajustado", "PnL Realizado", "Risco (Pior Caso)", "Dias"]],
    body: input.perPortfolio.map(r => [
      r.p.nome,
      r.ajustado.toFixed(2),
      fmt(r.realizado),
      pct(r.util),
      String(r.dias.toFixed(0))
    ]),
    didParseCell: (data) => {
      if (data.section === "body") {
        if (data.column.index === 1) data.cell.styles.fontStyle = "bold";
        if (data.column.index === 2) {
          const val = input.perPortfolio[data.row.index].realizado;
          data.cell.styles.textColor = val >= 0 ? [30, 110, 60] : [170, 40, 40];
        }
      }
    }
  });
  y = (doc as any).lastAutoTable.finalY + 20;

  heading("2. Análise por Portfólio");
  y += 6;

  for (const r of input.perPortfolio) {
    ensureSpace(120);
    const p = r.p;
    doc.setTextColor(20, 20, 30);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.text(p.nome, M, y);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(100);
    const meta = `${r.moedas} moeda(s) · ${r.abertas} aberta(s) · ${p.hedge_mode ? "long+short" : "long"} · modo ${p.modo} · execução ${p.execucao_modo ?? "dry_run"}`;
    doc.text(meta, M, y + 14);
    doc.setTextColor(20, 20, 30);
    y += 24;

    autoTable(doc, {
      startY: y,
      theme: "grid",
      styles: { fontSize: 9, cellPadding: 5 },
      headStyles: { fillColor: [55, 55, 75], textColor: 255 },
      head: [["Capital", "PnL Total", "ROI", "ROI Anual", "WR", "PF", "W/L", "Risco"]],
      body: [[
        formatUsd(Number(p.capital_usd)),
        fmt(Number(p.lucro_acumulado)),
        pct(r.roi),
        pct(r.roiAnual),
        pct(r.winRate),
        pf(r.pf),
        `${r.wins}/${r.losses}`,
        pct(r.util),
      ]],
    });
    y = (doc as any).lastAutoTable.finalY + 8;

    // PnL Realizado × Não-Realizado
    const unr = r.unrealized ?? 0;
    const totalMtm = r.realizado + unr;
    autoTable(doc, {
      startY: y,
      theme: "grid",
      styles: { fontSize: 9, cellPadding: 5 },
      headStyles: { fillColor: [40, 90, 60], textColor: 255 },
      head: [["Realizado (fechadas)", "Não-realizado (abertas)", "Total (mark-to-market)"]],
      body: [[
        `${fmt(r.realizado)}  (${r.wins}W / ${r.losses}L)`,
        `${fmt(unr)}  (${r.abertas} aberta(s))`,
        fmt(totalMtm),
      ]],
    });
    y = (doc as any).lastAutoTable.finalY + 6;

    if (unr < 0 && Math.abs(unr) > Math.max(0, r.realizado)) {
      doc.setFillColor(255, 235, 235);
      doc.rect(M, y, W - M * 2, 22, "F");
      doc.setTextColor(170, 40, 40);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.text(`ATENÇÃO: lucro no papel — posições abertas somam ${fmt(unr)}, maior (em módulo) que o realizado (${fmt(r.realizado)}).`, M + 6, y + 14);
      doc.setTextColor(20, 20, 30);
      doc.setFont("helvetica", "normal");
      y += 28;
    }

    if (r.openLegs && r.openLegs.length > 0) {
      autoTable(doc, {
        startY: y,
        theme: "striped",
        styles: { fontSize: 8, cellPadding: 3 },
        headStyles: { fillColor: [80, 80, 100], textColor: 255 },
        head: [["Moeda", "Lado", "Avg", "Preço", "SO", "PnL não-realizado"]],
        body: r.openLegs.map((l) => [
          l.symbol.replace(/USDT$/, ""),
          l.lado ?? "-",
          l.avg.toFixed(6),
          l.price != null ? l.price.toFixed(6) : "-",
          String(l.so_usadas),
          fmt(l.pnl),
        ]),
      });
      y = (doc as any).lastAutoTable.finalY + 8;
    }


    // Análise deste portfólio
    const closedP = input.ordens.filter((o) => o.portfolio_id === p.id && o.pnl_usd != null && (o.tipo === "tp" || o.tipo === "stop"));
    const ana = analisar(closedP);
    const diag = diagnostico(ana);

    autoTable(doc, {
      startY: y,
      theme: "grid",
      styles: { fontSize: 8.5, cellPadding: 4 },
      headStyles: { fillColor: [70, 70, 90], textColor: 255 },
      head: [["Indicador", "Valor", "Indicador", "Valor"]],
      body: [
        ["Ganho médio", formatUsd(ana.avgWin), "Perda média", formatUsd(ana.avgLoss)],
        ["Payoff", pf(ana.payoff), "Expectativa/op", fmt(ana.expectancy)],
        ["TPs / Stops", `${ana.tps} / ${ana.stops}`, "Streak +/−", `${ana.maxWinStreak} / ${ana.maxLossStreak}`],
        [
          "Maior ganho",
          ana.biggestWin ? `${ana.biggestWin.symbol} ${fmt(Number(ana.biggestWin.pnl_usd))}` : "-",
          "Maior perda",
          ana.biggestLoss ? `${ana.biggestLoss.symbol} ${fmt(Number(ana.biggestLoss.pnl_usd))}` : "-",
        ],
      ],
    });
    y = (doc as any).lastAutoTable.finalY + 8;

    if (diag.porqueGanha.length > 0) {
      heading("Por que ganha", 10);
      bulletList(diag.porqueGanha, [30, 110, 60]);
    }
    if (diag.porquePerde.length > 0) {
      heading("Por que perde", 10);
      bulletList(diag.porquePerde, [170, 40, 40]);
    }
    if (diag.acoes.length > 0) {
      heading("Ações sugeridas", 10);
      bulletList(diag.acoes, [140, 100, 20]);
    }

    // Recomendações vindas da tela
    if (r.recs.length > 0) {
      ensureSpace(40);
      heading("Alertas de configuração", 10);
      y += 2;
      autoTable(doc, {
        startY: y + 4,
        theme: "striped",
        styles: { fontSize: 8.5, cellPadding: 4 },
        columnStyles: { 0: { cellWidth: 60, fontStyle: "bold" }, 1: { cellWidth: "auto" } },
        body: r.recs.map((rec) => [
          { critico: "CRÍTICO", atencao: "ATENÇÃO", otimizar: "OTIMIZAR", ok: "OK" }[rec.level],
          rec.texto,
        ]),
        didParseCell: (data) => {
          if (data.column.index === 0) {
            const lvl = r.recs[data.row.index].level;
            const color: [number, number, number] = lvl === "critico" ? [200, 40, 40] : lvl === "atencao" ? [200, 140, 20] : lvl === "otimizar" ? [180, 140, 30] : [40, 140, 60];
            data.cell.styles.textColor = color;
          }
        },
      });
      y = (doc as any).lastAutoTable.finalY + 10;
    }

    // Moedas por symbol deste portfólio
    if (ana.perSymbol.length > 0) {
      ensureSpace(60);
      heading("Desempenho por moeda", 10);
      y += 2;
      autoTable(doc, {
        startY: y + 4,
        theme: "grid",
        styles: { fontSize: 8, cellPadding: 3.5 },
        headStyles: { fillColor: [55, 55, 75], textColor: 255 },
        head: [["Symbol", "Ops", "W", "L", "WR", "PnL"]],
        body: ana.perSymbol.map((s) => [s.symbol, String(s.total), String(s.wins), String(s.losses), pct(s.wr), fmt(s.pnl)]),
        didParseCell: (data) => {
          if (data.section === "body" && data.column.index === 5) {
            const row = ana.perSymbol[data.row.index];
            data.cell.styles.textColor = row.pnl > 0 ? [30, 110, 60] : row.pnl < 0 ? [170, 40, 40] : [80, 80, 80];
            data.cell.styles.fontStyle = "bold";
          }
        },
      });
      y = (doc as any).lastAutoTable.finalY + 10;
    }

    // Moedas configuradas
    const cfgs = input.cfgs[p.id] ?? [];
    const estados = input.estados.filter((e) => e.portfolio_id === p.id);
    if (cfgs.length > 0) {
      ensureSpace(60);
      heading("Configuração das moedas", 10);
      y += 2;
      autoTable(doc, {
        startY: y + 4,
        theme: "grid",
        styles: { fontSize: 8, cellPadding: 3.5 },
        headStyles: { fillColor: [55, 55, 75], textColor: 255 },
        head: [["Symbol", "Estratégia", "Posição", "1ª Long", "1ª Short", "Estado"]],
        body: cfgs.map((c) => {
          const st = estados.find((e) => e.symbol === c.symbol);
          const estado = st ? (st.pausada ? `pausada${st.erro ? ` (${st.erro})` : ""}` : st.ciclo_ativo ? "aberta" : "aguardando") : "-";
          return [c.symbol, c.estrategia, c.posicao, formatUsd(Number(c.first_order_long_usd)), formatUsd(Number(c.first_order_short_usd)), estado];
        }),
      });
      y = (doc as any).lastAutoTable.finalY + 10;
    }

    // Últimas ordens
    const os = input.ordens.filter((o) => o.portfolio_id === p.id).slice(0, 20);
    if (os.length > 0) {
      ensureSpace(60);
      heading("Últimas ordens (até 20)", 10);
      y += 2;
      autoTable(doc, {
        startY: y + 4,
        theme: "grid",
        styles: { fontSize: 8, cellPadding: 3.5 },
        headStyles: { fillColor: [55, 55, 75], textColor: 255 },
        head: [["Data", "Symbol", "Tipo", "PnL"]],
        body: os.map((o) => [
          dateBR(o.created_at),
          o.symbol,
          o.tipo,
          o.pnl_usd != null ? fmt(Number(o.pnl_usd)) : "-",
        ]),
      });
      y = (doc as any).lastAutoTable.finalY + 16;
    }

    y += 6;
  }

  // Glossário
  doc.addPage(); y = M;
  heading("Glossário");
  y += 6;
  paragraph("Taxa de acerto (WR): % de operações fechadas com lucro. Acima de 60% é forte; abaixo de 50% exige payoff alto para compensar.");
  paragraph("Profit Factor (PF): ganho bruto ÷ perda bruta. >1 é lucro; >1.5 é bom; >2 é excelente.");
  paragraph("Payoff: ganho médio ÷ perda média. Mede se um único acerto cobre uma derrota.");
  paragraph("Expectativa por operação: lucro médio esperado a cada operação. Se negativo, o sistema perde no longo prazo — mesmo com alguns TPs.");
  paragraph("TP × Stop: TPs são fechamentos no take-profit (positivos); Stops são no stop-loss (negativos). Muitos stops = grade sendo estourada.");
  paragraph("Risco (pior caso): % do capital usado se todas as camadas da grade forem acionadas em todas as moedas simultaneamente.");
  paragraph("Streak: maior sequência consecutiva de ganhos ou perdas. Sequências longas de perdas indicam regime de mercado adverso.");

  // Rodapé
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(140);
    doc.text(`Página ${i} de ${pages}`, W - M, H - 20, { align: "right" });
    doc.text("Savicoin · Relatório de Portfólios", M, H - 20);
  }

  const fname = `relatorio-${now.toISOString().slice(0, 10)}.pdf`;
  doc.save(fname);
}
