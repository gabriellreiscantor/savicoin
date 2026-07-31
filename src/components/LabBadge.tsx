// Badge roxo do sandbox. Aparece em TUDO que pertence ao LAB para que nunca
// seja confundido com operação séria.
import { FlaskConical } from "lucide-react";

export function LabBadge({ className = "", withIcon = true }: { className?: string; withIcon?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-sm border border-[#a855f7]/50 bg-[#a855f7]/10 px-1.5 py-0.5 caps text-[9px] leading-none text-[#c084fc] ${className}`}
      title="Portfólio de laboratório — simulação local, nenhuma ordem real é enviada."
    >
      {withIcon && <FlaskConical size={9} />}
      lab
    </span>
  );
}
