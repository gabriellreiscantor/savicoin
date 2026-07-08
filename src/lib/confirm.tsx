// Diálogo de confirmação estilizado, com API imperativa.
// Uso: `if (!(await confirm({ title, description, confirmText, tone }))) return;`
// Mount único: <ConfirmHost /> em __root.
import { useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type Tone = "default" | "danger";
type Opts = {
  title: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  tone?: Tone;
};

type Pending = Opts & { resolve: (v: boolean) => void };

let setPendingExternal: ((p: Pending | null) => void) | null = null;

export function confirm(opts: Opts): Promise<boolean> {
  return new Promise((resolve) => {
    if (!setPendingExternal) {
      // Fallback caso o host não esteja montado (SSR/testes).
      // eslint-disable-next-line no-alert
      resolve(typeof window !== "undefined" ? window.confirm(opts.title) : false);
      return;
    }
    setPendingExternal({ ...opts, resolve });
  });
}

export function ConfirmHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  useEffect(() => {
    setPendingExternal = setPending;
    return () => { setPendingExternal = null; };
  }, []);

  const open = !!pending;
  function close(result: boolean) {
    if (pending) pending.resolve(result);
    setPending(null);
  }

  const isDanger = pending?.tone === "danger";
  return (
    <AlertDialog open={open} onOpenChange={(v) => { if (!v) close(false); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{pending?.title}</AlertDialogTitle>
          {pending?.description && (
            <AlertDialogDescription className="whitespace-pre-line">
              {pending.description}
            </AlertDialogDescription>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => close(false)}>
            {pending?.cancelText ?? "Cancelar"}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={() => close(true)}
            className={isDanger ? "bg-[color:var(--loss)] text-white hover:bg-[color:var(--loss)]/90" : undefined}
          >
            {pending?.confirmText ?? "Confirmar"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
