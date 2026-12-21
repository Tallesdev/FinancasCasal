import { NextResponse, type NextRequest } from "next/server";
import { SEM_SESSAO, clienteAdmin, erro, sessao } from "@/lib/rotas";
import { canalEmail } from "@/lib/avisos/canais";
import { avisoDeTeste } from "@/lib/avisos/ajudantes";

export const runtime = "nodejs";

/**
 * E-mail de teste do aviso dos ajudantes (C49): manda só pra quem está
 * logado, pro e-mail da própria conta. Serve pra conferir a chave do
 * Resend sem esperar o dia do pagamento.
 */
export async function POST(request: NextRequest) {
  const s = await sessao();
  if (!s) return SEM_SESSAO();
  const canal = canalEmail();
  if (!canal.ligado()) return erro("O e-mail ainda não está configurado (falta RESEND_API_KEY na Vercel).", 503);
  if (!process.env.SUPABASE_SECRET_KEY) return erro("Falta SUPABASE_SECRET_KEY na Vercel.", 503);

  const u = await clienteAdmin().auth.admin.getUserById(s.userId);
  const email = u.data.user?.email;
  if (!email) return erro("Sua conta não tem e-mail.", 400);

  const r = await canal.enviar(email, avisoDeTeste(`${request.nextUrl.origin}/ajudantes`));
  if (!r.ok) {
    console.error("[api/avisos/teste]", r.erro);
    // O Resend sem domínio só entrega pro e-mail dono da conta dele.
    const soDono = /own email|testing emails|verify a domain/i.test(r.erro);
    return erro(
      soDono
        ? "O Resend só manda pro e-mail de quem criou a conta dele (sem domínio verificado). Entre no app com essa conta pra testar."
        : "Não deu para mandar o e-mail de teste.",
      502,
      r.erro
    );
  }
  return NextResponse.json({ ok: true, para: email });
}
