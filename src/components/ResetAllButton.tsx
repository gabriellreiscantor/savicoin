// Botão "Recomeçar do Zero" com modal de dupla confirmação.
// Ação destrutiva: arquiva os portfólios ativos DO ESCOPO + fecha posições abertas.
// O escopo é obrigatório no servidor: `scope="lab"` zera só o sandbox e
// `scope="serio"` zera só a operação séria — nunca os dois juntos.

import { useState } from "react";
import { toast } from "sonner";
import { useNavigate } from "@tanstack/react-router";
import { callEdge } from "@/lib/edge";
import type { Escopo } from "@/lib/lab";
import { AlertTriangle, RotateCcw, X } from "lucide-react";

export function ResetAllButton({ portfoliosAtivos, scope = "serio" }: { portfoliosAtivos: number; scope?: Escopo }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const [typed, setTyped] = useState("");
  const [rodando, setRodando] = useState(false);
  const navigate = useNavigate();
  const isLab = scope === "lab";


  function abrir() {
    setStep(1);
    setTyped("");
    setOpen(true);
  }
  function fechar() {
    if (rodando) return;
    setOpen(false);
    setStep(1);
    setTyped("");
  }

  async function executar() {
    if (typed !== "RESETAR") return;
    setRodando(true);
    try {
      const r = await callEdge<{ ok: boolean; arquivados: number; posicoes_fechadas: number }>("reset-all", { scope });
      toast.success(`${r.arquivados} portfólio(s) arquivado(s) · ${r.posicoes_fechadas} posição(ões) fechada(s)`);
      setOpen(false);
      navigate({ to: isLab ? "/lab" : "/new" });
    } catch (e) {
      toast.error(`Falha no reset: ${(e as Error).message}`);
    } finally {
      setRodando(false);
    }
  }


  return (
    <>
      <button
        type="button"
        onClick={abrir}
        disabled={portfoliosAtivos === 0}
        className={`inline-flex items-center gap-1.5 rounded-[8px] border bg-transparent px-2.5 py-1.5 text-[10px] caps transition disabled:opacity-30 disabled:cursor-not-allowed ${
          isLab
            ? "border-[#a855f7]/40 text-[#c084fc]/80 hover:border-[#a855f7] hover:text-[#c084fc]"
            : "border-[color:var(--loss)]/30 text-[color:var(--loss)]/80 hover:border-[color:var(--loss)] hover:text-[color:var(--loss)]"
        }`}
        title={portfoliosAtivos === 0
          ? "Nenhum portfólio ativo"
          : isLab ? "Arquiva todos os portfólios do LAB (não toca em operação séria)" : "Arquiva todos os portfólios sérios e começa do zero"}
      >
        <RotateCcw size={11} /> recomeçar {isLab ? "o lab" : "do zero"}
      </button>


      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={fechar}>
          <div
            className="w-full max-w-md rounded-[14px] border border-[color:var(--loss)]/40 bg-[color:var(--card)] p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertTriangle size={20} className="mt-0.5 shrink-0 text-[color:var(--loss)]" />
                <h3 className="font-display text-[15px]">{isLab ? "Recomeçar o LAB" : "Recomeçar do zero"}</h3>

              </div>
              <button
                type="button"
                onClick={fechar}
                disabled={rodando}
                className="text-[color:var(--fg-muted)] hover:text-[color:var(--foreground)] disabled:opacity-40"
              >
                <X size={16} />
              </button>
            </div>

            {step === 1 && (
              <>
                <div className="mt-3 space-y-2 text-[12px] text-[color:var(--foreground)]">
                  <p>Isso é uma ação destrutiva. Vai acontecer o seguinte, em ordem, para <b className="text-[color:var(--loss)]">{portfoliosAtivos}</b> portfólio(s) {isLab ? "do LAB" : "da operação séria"}:</p>
                  <ol className="ml-1 space-y-1.5 text-[11.5px] text-[color:var(--fg-secondary)]">
                    <li><span className="mono text-[color:var(--accent-gold)]">1.</span> <b>Kill-switch ativado</b> — engine para de operar imediatamente.</li>
                    <li><span className="mono text-[color:var(--accent-gold)]">2.</span> <b>Todas as posições abertas são fechadas</b> {isLab ? "(simulação)" : "a mercado (real ou simulação)"}.</li>
                    <li><span className="mono text-[color:var(--accent-gold)]">3.</span> <b>Portfólios arquivados</b> — somem do {isLab ? "painel do LAB" : "dashboard ativo"}.</li>
                    <li><span className="mono text-[color:var(--accent-gold)]">4.</span> <b>Histórico apagado</b> — ordens, PnL diário e contadores voltam a zero.</li>
                  </ol>
                  <div className={`mt-2 rounded-[8px] border p-2 text-[11px] ${isLab ? "border-[#a855f7]/30 bg-[#a855f7]/5 text-[#c084fc]" : "border-[color:var(--loss)]/30 bg-[color:var(--loss)]/5 text-[color:var(--loss)]"}`}>
                    {isLab
                      ? <>✓ Escopo <b>LAB apenas</b>: seus portfólios sérios não são tocados. Ainda assim, <b>não é reversível</b> dentro do laboratório.</>
                      : <>⚠ Reset total: <b>não é reversível</b>. O calendário de PnL e o log de ordens serão esvaziados. Portfólios do LAB não são afetados.</>}
                  </div>
                  <p className="text-[11px] text-[color:var(--fg-muted)]">
                    Depois disso você vai {isLab ? "voltar ao painel do LAB para montar um teste novo." : "pro wizard para começar um setup novo com o SaviSetup."}
                  </p>

                </div>
                <div className="mt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={fechar}
                    className="rounded-[8px] border border-[color:var(--border)] px-3 py-1.5 text-[11px] text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="rounded-[8px] border border-[color:var(--loss)]/60 bg-[color:var(--loss)]/10 px-3 py-1.5 text-[11px] text-[color:var(--loss)] hover:bg-[color:var(--loss)]/20"
                  >
                    Entendi, prosseguir →
                  </button>
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <div className="mt-3 space-y-2 text-[12px]">
                  <p>Para confirmar, digite <b className="mono text-[color:var(--loss)]">RESETAR</b> no campo abaixo:</p>
                  <input
                    type="text"
                    autoFocus
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    disabled={rodando}
                    placeholder="RESETAR"
                    className="mono mt-1 w-full rounded-[8px] border border-[color:var(--border)] bg-[color:var(--background)] px-3 py-2 text-sm outline-none focus:border-[color:var(--loss)] disabled:opacity-40"
                  />
                </div>
                <div className="mt-4 flex justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    disabled={rodando}
                    className="rounded-[8px] border border-[color:var(--border)] px-3 py-1.5 text-[11px] text-[color:var(--fg-secondary)] hover:text-[color:var(--foreground)] disabled:opacity-40"
                  >
                    ← Voltar
                  </button>
                  <button
                    type="button"
                    onClick={executar}
                    disabled={typed !== "RESETAR" || rodando}
                    className="rounded-[8px] bg-[color:var(--loss)] px-3 py-1.5 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    {rodando ? "arquivando..." : "Confirmar reset"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
