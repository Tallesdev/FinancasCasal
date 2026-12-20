import type { Helper, HelperDay, HelperPayment } from "./types";

/**
 * Ajudantes (C48). Tudo aqui é conta pura, sem banco.
 *
 * Regras:
 *  - Diária = o valor da empresa (R$ 150) ou o do ajudante, se ele tem um.
 *    Meia diária = metade. O valor de cada dia pode ser trocado na mão.
 *  - O ciclo vai do dia do pagamento (5) até a véspera do próximo (dia 4 do
 *    mês seguinte), e é pago no dia 5 seguinte.
 *  - Um pagamento é de um ajudante num ciclo e vira um gasto da empresa.
 */

const centavos = (v: number) => Math.round(v * 100) / 100;

function dia(iso: string, somar: number) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const data = new Date(Date.UTC(y, m - 1, d + somar));
  return data.toISOString().slice(0, 10);
}

function noMes(ano: number, mes: number, d: number) {
  const data = new Date(Date.UTC(ano, mes - 1, d));
  return data.toISOString().slice(0, 10);
}

export type Ciclo = {
  /** Primeiro dia (o dia do pagamento do ciclo anterior). */
  inicio: string;
  /** Último dia (a véspera do pagamento). */
  fim: string;
  /** Quando paga: o dia seguinte ao fim. */
  pagamento: string;
};

/** O ciclo que contém a data. `diaDoPagamento` de 1 a 28. */
export function cicloDe(data: string, diaDoPagamento: number): Ciclo {
  const [ano, mes, d] = data.slice(0, 10).split("-").map(Number);
  const inicio = d >= diaDoPagamento ? noMes(ano, mes, diaDoPagamento) : noMes(ano, mes - 1, diaDoPagamento);
  const [ai, mi] = inicio.split("-").map(Number);
  const pagamento = noMes(ai, mi + 1, diaDoPagamento);
  return { inicio, fim: dia(pagamento, -1), pagamento };
}

/** O ciclo antes (-1) ou depois (+1) deste. */
export function cicloVizinho(ciclo: Ciclo, passo: number, diaDoPagamento: number): Ciclo {
  return passo < 0 ? cicloDe(dia(ciclo.inicio, -1), diaDoPagamento) : cicloDe(ciclo.pagamento, diaDoPagamento);
}

/** A diária deste ajudante (a dele, ou a da empresa). */
export function diariaDe(ajudante: Pick<Helper, "day_rate"> | undefined, daEmpresa: number): number {
  return Number(ajudante?.day_rate ?? 0) > 0 ? Number(ajudante!.day_rate) : daEmpresa;
}

/** O valor sugerido do dia: a diária, ou metade dela. */
export function valorDoDia(tipo: HelperDay["kind"], diaria: number): number {
  return centavos(tipo === "half" ? diaria / 2 : diaria);
}

export type ResumoDoAjudante = {
  ajudante: Helper;
  dias: HelperDay[];
  diarias: number;
  meias: number;
  subtotalDiarias: number;
  subtotalMeias: number;
  total: number;
  /** O pagamento deste ciclo, se já foi pago. */
  pagamento: HelperPayment | null;
  /** O que ainda não foi pago (dias lançados depois, ou ciclo aberto). */
  aPagar: number;
};

export type ResumoDoCiclo = {
  ajudantes: ResumoDoAjudante[];
  diarias: number;
  meias: number;
  subtotalDiarias: number;
  subtotalMeias: number;
  total: number;
  pago: number;
  aPagar: number;
};

export function resumoDoCiclo(
  ciclo: Ciclo,
  ajudantes: Helper[],
  dias: HelperDay[],
  pagamentos: HelperPayment[]
): ResumoDoCiclo {
  const noCiclo = dias
    .filter((d) => d.work_date >= ciclo.inicio && d.work_date <= ciclo.fim)
    .sort((a, b) => a.work_date.localeCompare(b.work_date) || a.created_at.localeCompare(b.created_at));

  const linhas: ResumoDoAjudante[] = [];
  for (const ajudante of ajudantes) {
    const seus = noCiclo.filter((d) => d.helper_id === ajudante.id);
    if (!seus.length) continue;
    const somar = (lista: HelperDay[]) => centavos(lista.reduce((t, d) => t + Number(d.amount), 0));
    const inteiras = seus.filter((d) => d.kind === "full");
    const meias = seus.filter((d) => d.kind === "half");
    linhas.push({
      ajudante,
      dias: seus,
      diarias: inteiras.length,
      meias: meias.length,
      subtotalDiarias: somar(inteiras),
      subtotalMeias: somar(meias),
      total: somar(seus),
      pagamento:
        pagamentos.find((p) => p.helper_id === ajudante.id && p.cycle_start === ciclo.inicio) ?? null,
      aPagar: somar(seus.filter((d) => !d.payment_id)),
    });
  }
  linhas.sort((a, b) => a.ajudante.name.localeCompare(b.ajudante.name, "pt-BR"));

  const soma = (f: (l: ResumoDoAjudante) => number) => centavos(linhas.reduce((t, l) => t + f(l), 0));
  const total = soma((l) => l.total);
  const aPagar = soma((l) => l.aPagar);
  return {
    ajudantes: linhas,
    diarias: linhas.reduce((t, l) => t + l.diarias, 0),
    meias: linhas.reduce((t, l) => t + l.meias, 0),
    subtotalDiarias: soma((l) => l.subtotalDiarias),
    subtotalMeias: soma((l) => l.subtotalMeias),
    total,
    pago: centavos(total - aPagar),
    aPagar,
  };
}

// ------------------------------------------------------- valor por extenso

const UNIDADES = ["", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const DEZENAS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const CENTENAS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos", "setecentos", "oitocentos", "novecentos"];

/** 0 a 999 por extenso. */
function ate999(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "cem";
  const c = Math.floor(n / 100);
  const resto = n % 100;
  const partes: string[] = [];
  if (c) partes.push(CENTENAS[c]);
  if (resto) {
    if (resto < 20) partes.push(UNIDADES[resto]);
    else {
      const d = Math.floor(resto / 10);
      const u = resto % 10;
      partes.push(u ? `${DEZENAS[d]} e ${UNIDADES[u]}` : DEZENAS[d]);
    }
  }
  return partes.join(" e ");
}

/** Inteiro por extenso (até 999.999.999). */
function inteiro(n: number): string {
  if (n === 0) return "zero";
  const milhoes = Math.floor(n / 1_000_000);
  const milhares = Math.floor((n % 1_000_000) / 1000);
  const resto = n % 1000;
  const grupos: string[] = [];
  if (milhoes) grupos.push(milhoes === 1 ? "um milhão" : `${ate999(milhoes)} milhões`);
  if (milhares) grupos.push(milhares === 1 ? "mil" : `${ate999(milhares)} mil`);
  if (resto) grupos.push(ate999(resto));
  if (grupos.length === 1) return grupos[0];
  // "e" antes do último grupo quando ele é redondo ou menor que cem:
  // "mil e quinhentos", "mil e vinte"; senão vírgula: "mil, duzentos e dez".
  const ultimo = grupos.pop()!;
  const junta = resto && (resto < 100 || resto % 100 === 0) ? " e " : ", ";
  return `${grupos.join(", ")}${resto ? junta : ""}${ultimo}`;
}

/** R$ 1.500,50 → "mil e quinhentos reais e cinquenta centavos". Pro recibo. */
export function porExtenso(valor: number): string {
  const total = Math.round(Math.abs(valor) * 100);
  const reais = Math.floor(total / 100);
  const cents = total % 100;
  const partes: string[] = [];
  if (reais) {
    const nome = inteiro(reais);
    // "um milhão de reais", "dois milhões de reais"
    const de = reais % 1_000_000 === 0 ? " de" : "";
    partes.push(`${nome}${de} ${reais === 1 ? "real" : "reais"}`);
  }
  if (cents) partes.push(`${ate999(cents)} ${cents === 1 ? "centavo" : "centavos"}`);
  return partes.length ? partes.join(" e ") : "zero real";
}
