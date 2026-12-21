import { cicloDe, type Ciclo } from "../ajudantes";
import { formatDate, money } from "../format";
import type { Aviso } from "./canais";

/**
 * O aviso do pagamento dos ajudantes (C49). Conta pura, sem banco.
 *
 * Regra: no dia do pagamento (o 5), se o ciclo que acabou ontem tem dia de
 * ajudante ainda não pago, avisa — quanto é e pra quem. Antes ou depois
 * desse dia a rotina não manda nada; o aviso no Início do app continua
 * aparecendo enquanto houver coisa a pagar.
 */

/** A data de hoje em Brasília (o servidor roda em UTC). */
export function hojeEmBrasilia(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
}

/** O ciclo que vence hoje, ou nulo se hoje não é dia de pagamento. */
export function cicloQueVenceHoje(hoje: string, diaDoPagamento: number): Ciclo | null {
  if (Number(hoje.slice(8, 10)) !== diaDoPagamento) return null;
  const [y, m, d] = hoje.split("-").map(Number);
  const ontem = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  const ciclo = cicloDe(ontem, diaDoPagamento);
  return ciclo.pagamento === hoje ? ciclo : null;
}

export type APagar = { nome: string; diarias: number; meias: number; total: number };

/** Junta os dias não pagos por ajudante. */
export function somarAPagar(
  dias: { helper_id: string; kind: "full" | "half"; amount: number }[],
  nomes: Map<string, string>
): APagar[] {
  const porAjudante = new Map<string, APagar>();
  for (const d of dias) {
    const linha = porAjudante.get(d.helper_id) ?? { nome: nomes.get(d.helper_id) ?? "Ajudante", diarias: 0, meias: 0, total: 0 };
    if (d.kind === "full") linha.diarias++;
    else linha.meias++;
    linha.total = Math.round((linha.total + Number(d.amount)) * 100) / 100;
    porAjudante.set(d.helper_id, linha);
  }
  return [...porAjudante.values()].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

const escapar = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function detalhe(l: APagar) {
  return [
    l.diarias ? `${l.diarias} ${l.diarias === 1 ? "diária" : "diárias"}` : null,
    l.meias ? `${l.meias} ${l.meias === 1 ? "meia" : "meias"}` : null,
  ]
    .filter(Boolean)
    .join(" e ");
}

export function avisoDoPagamento(ciclo: Ciclo, linhas: APagar[], linkDoApp: string): Aviso {
  const total = Math.round(linhas.reduce((t, l) => t + l.total, 0) * 100) / 100;
  const periodo = `${formatDate(ciclo.inicio)} a ${formatDate(ciclo.fim)}`;
  const assunto = `Pagamento dos ajudantes hoje: ${money(total)}`;
  const texto = [
    `Hoje (${formatDate(ciclo.pagamento)}) é dia de pagar os ajudantes do ciclo ${periodo}.`,
    "",
    ...linhas.map((l) => `- ${l.nome}: ${detalhe(l)} = ${money(l.total)}`),
    "",
    `Total: ${money(total)}`,
    "",
    `Imprima o recibo, colha a assinatura e marque como pago: ${linkDoApp}`,
  ].join("\n");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111;line-height:1.5">
<p>Hoje (<strong>${formatDate(ciclo.pagamento)}</strong>) é dia de pagar os ajudantes do ciclo ${periodo}.</p>
<table style="border-collapse:collapse;margin:12px 0">
${linhas
  .map(
    (l) =>
      `<tr><td style="padding:4px 16px 4px 0">${escapar(l.nome)}</td><td style="padding:4px 16px 4px 0;color:#555">${detalhe(l)}</td><td style="padding:4px 0;text-align:right"><strong>${money(l.total)}</strong></td></tr>`
  )
  .join("\n")}
<tr><td colspan="2" style="padding:8px 16px 0 0;border-top:1px solid #ddd">Total</td><td style="padding:8px 0 0;border-top:1px solid #ddd;text-align:right"><strong>${money(total)}</strong></td></tr>
</table>
<p><a href="${escapar(linkDoApp)}" style="display:inline-block;background:#111;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Abrir os ajudantes</a></p>
<p style="color:#777;font-size:13px">Imprima o recibo, colha a assinatura e marque como pago. Aviso automático do RumoFácil.</p>
</div>`;
  return { assunto, texto, html };
}

/** E-mail de teste: pra conferir que a chave do Resend está certa. */
export function avisoDeTeste(linkDoApp: string): Aviso {
  return {
    assunto: "Teste do aviso dos ajudantes",
    texto: `Se você recebeu este e-mail, o aviso do pagamento dos ajudantes está funcionando.\n\n${linkDoApp}`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#111">
<p>Se você recebeu este e-mail, o aviso do pagamento dos ajudantes está funcionando.</p>
<p>No dia do pagamento chega um e-mail como este, com quanto é e pra quem.</p>
<p><a href="${escapar(linkDoApp)}">Abrir os ajudantes</a></p></div>`,
  };
}
