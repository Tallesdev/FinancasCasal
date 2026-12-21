/**
 * Canais de aviso (C49). SÓ DO SERVIDOR.
 *
 * O aviso é montado uma vez (assunto, texto, html) e cada canal entrega do
 * seu jeito. Hoje: e-mail pelo Resend. O WhatsApp já tem o lugar dele aqui:
 * quando houver um provedor (API oficial do WhatsApp Business, Z-API,
 * Twilio…), é só implementar `enviar` e ligar pelas variáveis de ambiente —
 * a rotina diária e o resto do app não mudam.
 *
 * Nada aqui roda no navegador: push do PWA falha em muito celular, e o
 * aviso não pode depender de o app estar aberto.
 */

export type Aviso = {
  assunto: string;
  /** Texto puro: vai no e-mail como alternativa e serve pro WhatsApp. */
  texto: string;
  html: string;
};

export type Destino = { nome: string; email: string | null; telefone: string | null };

export type Resultado = { ok: true; id?: string } | { ok: false; erro: string };

export type Canal = {
  nome: "email" | "whatsapp";
  /** Está configurado neste ambiente? Canal desligado é pulado. */
  ligado: () => boolean;
  /** Pra quem deste destino o canal entrega (e-mail, telefone). Nulo = não tem como. */
  enderecoDe: (d: Destino) => string | null;
  enviar: (para: string, aviso: Aviso) => Promise<Resultado>;
};

/** Remetente. Sem domínio verificado no Resend, só o de teste funciona. */
const REMETENTE = () => process.env.AVISO_REMETENTE || "RumoFácil <onboarding@resend.dev>";

export function canalEmail(f: typeof fetch = fetch): Canal {
  return {
    nome: "email",
    ligado: () => Boolean(process.env.RESEND_API_KEY),
    enderecoDe: (d) => d.email,
    async enviar(para, aviso) {
      try {
        const r = await f("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: REMETENTE(),
            to: [para],
            subject: aviso.assunto,
            text: aviso.texto,
            html: aviso.html,
          }),
        });
        const corpo = (await r.json().catch(() => ({}))) as { id?: string; message?: string };
        if (!r.ok) return { ok: false, erro: `Resend ${r.status}: ${corpo.message ?? "erro"}` };
        return { ok: true, id: corpo.id };
      } catch (e) {
        return { ok: false, erro: `Resend fora do ar: ${e instanceof Error ? e.message : String(e)}` };
      }
    },
  };
}

/**
 * WhatsApp: o lugar já existe, o provedor ainda não. Fica desligado até
 * WHATSAPP_API_URL e WHATSAPP_TOKEN existirem; aí é trocar o corpo do
 * pedido pelo do provedor escolhido.
 */
export function canalWhatsApp(f: typeof fetch = fetch): Canal {
  return {
    nome: "whatsapp",
    ligado: () => Boolean(process.env.WHATSAPP_API_URL && process.env.WHATSAPP_TOKEN),
    enderecoDe: (d) => d.telefone,
    async enviar(para, aviso) {
      try {
        const r = await f(process.env.WHATSAPP_API_URL!, {
          method: "POST",
          headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
          body: JSON.stringify({ to: para, text: aviso.texto }),
        });
        if (!r.ok) return { ok: false, erro: `WhatsApp ${r.status}` };
        return { ok: true };
      } catch (e) {
        return { ok: false, erro: `WhatsApp fora do ar: ${e instanceof Error ? e.message : String(e)}` };
      }
    },
  };
}

/** Os canais ligados neste ambiente, na ordem de preferência. */
export function canaisLigados(f: typeof fetch = fetch): Canal[] {
  return [canalEmail(f), canalWhatsApp(f)].filter((c) => c.ligado());
}
