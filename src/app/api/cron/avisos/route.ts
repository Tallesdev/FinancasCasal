import { NextResponse, type NextRequest } from "next/server";
import { clienteAdmin, erro } from "@/lib/rotas";
import { canaisLigados } from "@/lib/avisos/canais";
import { hojeEmBrasilia } from "@/lib/avisos/ajudantes";
import { rodarAvisos } from "@/lib/avisos/rotina";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Rotina diária dos avisos (C49). Chamada pela Vercel (vercel.json, crons)
 * todo dia às 8h de Brasília. A Vercel manda `Authorization: Bearer
 * CRON_SECRET`; sem isso, ninguém de fora dispara e-mail.
 *
 * `?data=AAAA-MM-DD` finge que hoje é outro dia — pra testar na mão, com o
 * mesmo segredo.
 */
export async function GET(request: NextRequest) {
  const segredo = process.env.CRON_SECRET;
  if (!segredo) return erro("CRON_SECRET não configurado.", 503);
  if (request.headers.get("authorization") !== `Bearer ${segredo}`) return erro("Não autorizado.", 401);
  if (!process.env.SUPABASE_SECRET_KEY) return erro("SUPABASE_SECRET_KEY não configurada.", 503);

  const pedida = request.nextUrl.searchParams.get("data");
  const hoje = pedida && /^\d{4}-\d{2}-\d{2}$/.test(pedida) ? pedida : hojeEmBrasilia();
  const canais = canaisLigados();
  if (!canais.length) return erro("Nenhum canal de aviso ligado (falta RESEND_API_KEY).", 503);

  const link = `${request.nextUrl.origin}/ajudantes`;
  const { relatorios, erro: falha } = await rodarAvisos(clienteAdmin(), hoje, canais, link);
  if (falha) {
    console.error("[cron/avisos]", falha);
    return erro("Não deu para ler as empresas.", 500, falha);
  }
  console.log("[cron/avisos]", hoje, JSON.stringify(relatorios));
  return NextResponse.json({ hoje, canais: canais.map((c) => c.nome), relatorios });
}
