import type { SupabaseClient } from "@supabase/supabase-js";
import { avisoDoPagamento, cicloQueVenceHoje, somarAPagar } from "./ajudantes";
import type { Canal, Destino } from "./canais";

/**
 * A rotina diária dos avisos (C49). SÓ DO SERVIDOR, com a chave secreta
 * (passa por cima da RLS pra olhar todas as empresas).
 *
 * Pra cada empresa em que hoje é dia de pagar os ajudantes e ainda tem dia
 * não pago no ciclo que acabou: manda o aviso pra cada sócio, em cada canal
 * ligado, uma vez só (notifications_log, migração 028).
 */

export const TIPO_AVISO = "ajudantes_pagamento";

export type Envio = { canal: string; para: string; status: "enviado" | "falhou" | "já tinha ido"; erro?: string };
export type Relatorio = { empresa: string; ciclo: string; total: number; envios: Envio[] };

/** t***@gmail.com — o relatório vai pros logs da Vercel. */
export function mascarar(endereco: string) {
  const [nome, dominio] = endereco.split("@");
  if (!dominio) return `${endereco.slice(0, 3)}***`;
  return `${nome.slice(0, 1)}***@${dominio}`;
}

export async function rodarAvisos(
  admin: SupabaseClient,
  hoje: string,
  canais: Canal[],
  linkDoApp: string
): Promise<{ relatorios: Relatorio[]; erro?: string }> {
  const empresas = await admin
    .from("households")
    .select("id, name, helper_cycle_day")
    .eq("kind", "empresa");
  if (empresas.error) return { relatorios: [], erro: empresas.error.message };

  const relatorios: Relatorio[] = [];
  for (const casa of empresas.data ?? []) {
    const ciclo = cicloQueVenceHoje(hoje, Number(casa.helper_cycle_day ?? 5));
    if (!ciclo) continue;

    const [dias, ajudantes] = await Promise.all([
      admin
        .from("helper_days")
        .select("helper_id, kind, amount")
        .eq("household_id", casa.id)
        .gte("work_date", ciclo.inicio)
        .lte("work_date", ciclo.fim)
        .is("payment_id", null),
      admin.from("helpers").select("id, name").eq("household_id", casa.id),
    ]);
    if (dias.error || ajudantes.error) {
      relatorios.push({ empresa: casa.name, ciclo: ciclo.inicio, total: 0, envios: [{ canal: "-", para: "-", status: "falhou", erro: (dias.error ?? ajudantes.error)!.message }] });
      continue;
    }
    if (!dias.data?.length) continue;

    const linhas = somarAPagar(
      dias.data as { helper_id: string; kind: "full" | "half"; amount: number }[],
      new Map((ajudantes.data ?? []).map((a) => [a.id as string, a.name as string]))
    );
    const aviso = avisoDoPagamento(ciclo, linhas, linkDoApp);
    const total = linhas.reduce((t, l) => t + l.total, 0);

    // Os sócios e os e-mails deles (o e-mail fica no auth, não no perfil).
    const socios = await admin.from("profiles").select("id, display_name").eq("household_id", casa.id);
    const destinos: Destino[] = [];
    for (const s of socios.data ?? []) {
      const u = await admin.auth.admin.getUserById(s.id as string);
      destinos.push({ nome: s.display_name as string, email: u.data.user?.email ?? null, telefone: null });
    }

    const envios: Envio[] = [];
    for (const canal of canais) {
      for (const destino of destinos) {
        const para = canal.enderecoDe(destino);
        if (!para) continue;
        const chave = { household_id: casa.id, kind: TIPO_AVISO, ref: ciclo.inicio, channel: canal.nome, recipient: para };
        const ja = await admin
          .from("notifications_log")
          .select("status")
          .match(chave)
          .maybeSingle();
        if (ja.data?.status === "enviado") {
          envios.push({ canal: canal.nome, para: mascarar(para), status: "já tinha ido" });
          continue;
        }
        const r = await canal.enviar(para, aviso);
        await admin.from("notifications_log").upsert(
          { ...chave, status: r.ok ? "enviado" : "falhou", detail: r.ok ? (r.id ?? null) : r.erro.slice(0, 500), updated_at: new Date().toISOString() },
          { onConflict: "household_id,kind,ref,channel,recipient" }
        );
        envios.push({ canal: canal.nome, para: mascarar(para), status: r.ok ? "enviado" : "falhou", erro: r.ok ? undefined : r.erro });
      }
    }
    relatorios.push({ empresa: casa.name, ciclo: ciclo.inicio, total, envios });
  }
  return { relatorios };
}
