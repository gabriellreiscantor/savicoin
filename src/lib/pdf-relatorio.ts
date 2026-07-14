// Gerador de PDF completo do relatório.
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
  }>;
  ordens: Array<{ id: string; portfolio_id: string; pnl_usd: number | null; created_at: string; tipo: string; symbol: string }>;
  estados: Array<{ portfolio_id: string; symbol: string; pausada: boolean; erro: string | null; ciclo_ativo: boolean }>;
  cfgs: Record<string, any[]>;
};

const fmt = (n: number) => (n >= 0 ? "+" : "") + formatUsd(n);
const pct = (n: number) => `${n.toFixed(1)}%`;
const pf = (n: number) => (n === Infinity ? "∞" : n.toFixed(2));
const dateBR = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });

export function gerarPdfRelatorio(input: PdfInput) {
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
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

  // Panorama Geral
  doc.setTextColor(20, 20, 30);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text("Panorama Geral", M, y);
  y += 8;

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
  doc.setFontSize(8);
  doc.setTextColor(120);
  doc.text("Projeção linear pelo ritmo dos últimos 7 dias — não é garantia.", M, y);
  y += 16;

  // Por portfólio
  for (const r of input.perPortfolio) {
    if (y > 720) { doc.addPage(); y = M; }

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

    // Recomendações
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text("Recomendações", M, y);
    y += 4;
    const recRows = r.recs.map((rec) => {
      const tag = { critico: "CRÍTICO", atencao: "ATENÇÃO", otimizar: "OTIMIZAR", ok: "OK" }[rec.level];
      return [tag, rec.texto];
    });
    autoTable(doc, {
      startY: y + 4,
      theme: "striped",
      styles: { fontSize: 9, cellPadding: 5 },
      columnStyles: { 0: { cellWidth: 65, fontStyle: "bold" }, 1: { cellWidth: "auto" } },
      body: recRows,
      didParseCell: (data) => {
        if (data.column.index === 0) {
          const lvl = r.recs[data.row.index].level;
          const color: [number, number, number] = lvl === "critico" ? [200, 40, 40] : lvl === "atencao" ? [200, 140, 20] : lvl === "otimizar" ? [180, 140, 30] : [40, 140, 60];
          data.cell.styles.textColor = color;
        }
      },
    });
    y = (doc as any).lastAutoTable.finalY + 8;

    // Moedas configuradas
    const cfgs = input.cfgs[p.id] ?? [];
    const estados = input.estados.filter((e) => e.portfolio_id === p.id);
    if (cfgs.length > 0) {
      if (y > 700) { doc.addPage(); y = M; }
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.text("Moedas", M, y);
      y += 4;
      autoTable(doc, {
        startY: y + 4,
        theme: "grid",
        styles: { fontSize: 8, cellPadding: 4 },
        headStyles: { fillColor: [55, 55, 75], textColor: 255 },
        head: [["Symbol", "Estratégia", "Posição", "1ª Long", "1ª Short", "Estado"]],
        body: cfgs.map((c) => {
          const st = estados.find((e) => e.symbol === c.symbol);
          const estado = st ? (st.pausada ? `pausada${st.erro ? ` (${st.erro})` : ""}` : st.ciclo_ativo ? "aberta" : "aguardando") : "-";
          return [c.symbol, c.estrategia, c.posicao, formatUsd(Number(c.first_order_long_usd)), formatUsd(Number(c.first_order_short_usd)), estado];
        }),
      });
      y = (doc as any).lastAutoTable.finalY + 8;
    }

    // Últimas ordens
    const os = input.ordens.filter((o) => o.portfolio_id === p.id).slice(0, 20);
    if (os.length > 0) {
      if (y > 700) { doc.addPage(); y = M; }
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.text("Últimas ordens (até 20)", M, y);
      y += 4;
      autoTable(doc, {
        startY: y + 4,
        theme: "grid",
        styles: { fontSize: 8, cellPadding: 4 },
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
    } else {
      y += 8;
    }
  }

  // Rodapé com paginação
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(140);
    doc.text(`Página ${i} de ${pages}`, W - M, doc.internal.pageSize.getHeight() - 20, { align: "right" });
    doc.text("Savicoin · Relatório de Portfólios", M, doc.internal.pageSize.getHeight() - 20);
  }

  const fname = `relatorio-${now.toISOString().slice(0, 10)}.pdf`;
  doc.save(fname);
}
