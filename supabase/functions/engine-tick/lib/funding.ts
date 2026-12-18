// A taxa é uma fração horária. Um dado ausente não equivale a zero.
export type Quote = { price: number; rate: number | null; next: number | null };

export function fundingBlock(quote: Quote, short: boolean, now = Date.now()): string | null {
  const {rate, next} = quote;
  if (rate == null || !Number.isFinite(rate) || next == null ||
      !Number.isFinite(next) || next <= now || next > now + 3_600_000) {
    return "Funding indisponível ou vencido.";
  }
  const mins = (next - now) / 60_000;
  if (mins < 30 && (short ? -rate : rate) > 0.0005) {
    return `abertura adiada · funding ${(rate*100).toFixed(4)}% em ${mins.toFixed(0)}min`;
  }
  return null;
}
