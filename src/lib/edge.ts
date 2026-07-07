// Helper para chamar edge functions com o token do usuário.
import { supabase } from "@/integrations/supabase/client";

export async function callEdge<T = any>(name: string, body: Record<string, any>): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${name}`;
  const r = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const txt = await r.text();
  if (!r.ok) throw new Error(txt || r.statusText);
  try { return JSON.parse(txt) as T; } catch { return txt as any; }
}
