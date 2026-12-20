/**
 * Lucro e divisão da empresa (FASE_F.md, F3). Conta pura, sem banco.
 *
 * Regras (decisões 4, 5, 6 e 10 do FASE_F.md):
 *  - Lucro do mês = faturado − gastos do mês (faturado = cada parcela no
 *    seu mês, não o que já caiu na conta).
 *  - Mês com prejuízo fecha com prejuízo: não divide e NÃO abate do mês
 *    seguinte. O que fazer com ele é decidido por fora.
 *  - Mês com lucro: primeiro sai a reserva (%), o resto divide pela % de
 *    cada sócio.
 *  - Direito de cada sócio no ano = soma das partes dos meses com lucro.
 *    Falta retirar = direito − retiradas do ano.
 */

export type Parte = { user_id: string; pct: number };

export type MesDividido = {
  mes: string;
  faturou: number;
  gastou: number;
  /** Negativo = prejuízo. */
  lucro: number;
  reserva: number;
  /** Quanto coube a cada sócio no mês (vazio quando teve prejuízo). */
  partes: Record<string, number>;
};

const centavos = (v: number) => Math.round(v * 100) / 100;

/**
 * A % de cada sócio. Sem divisão salva (ou com sócio novo/que saiu),
 * divide igual entre quem está na empresa hoje.
 */
export function partesValidas(salvas: Parte[], membros: string[]): Parte[] {
  const soDosMembros = salvas.filter((p) => membros.includes(p.user_id));
  const soma = soDosMembros.reduce((t, p) => t + Number(p.pct), 0);
  if (soDosMembros.length === membros.length && Math.abs(soma - 100) < 0.01) {
    return soDosMembros.map((p) => ({ user_id: p.user_id, pct: Number(p.pct) }));
  }
  const igual = membros.length ? 100 / membros.length : 0;
  return membros.map((id) => ({ user_id: id, pct: igual }));
}

export function dividirMes(
  mes: string,
  faturou: number,
  gastou: number,
  reservaPct: number,
  partes: Parte[]
): MesDividido {
  const lucro = centavos(faturou - gastou);
  if (lucro <= 0) return { mes, faturou, gastou, lucro, reserva: 0, partes: {} };

  const reserva = centavos((lucro * reservaPct) / 100);
  const aDividir = lucro - reserva;
  const resultado: Record<string, number> = {};
  // O centavo que sobra do arredondamento vai pro último, pra soma bater.
  let distribuido = 0;
  partes.forEach((p, i) => {
    const valor =
      i === partes.length - 1 ? centavos(aDividir - distribuido) : centavos((aDividir * p.pct) / 100);
    resultado[p.user_id] = valor;
    distribuido = centavos(distribuido + valor);
  });
  return { mes, faturou, gastou, lucro, reserva, partes: resultado };
}

export type ResumoSocio = {
  user_id: string;
  pct: number;
  direito: number;
  retirado: number;
  /** Saldo que veio de anos anteriores (C42); entra no "falta". */
  anterior: number;
  /** Negativo = retirou mais do que coube até aqui. */
  falta: number;
};

export function resumoDoAno(
  meses: MesDividido[],
  partes: Parte[],
  retiradas: { user_id: string; amount: number }[],
  /** O que ficou de anos anteriores (C42): o que coube menos o que foi retirado. */
  anterior: Record<string, number> = {}
): { socios: ResumoSocio[]; lucroDoAno: number; prejuizoDoAno: number; reservaDoAno: number } {
  const socios = partes.map((p) => {
    const direito = centavos(meses.reduce((t, m) => t + (m.partes[p.user_id] ?? 0), 0));
    const retirado = centavos(
      retiradas.filter((r) => r.user_id === p.user_id).reduce((t, r) => t + Number(r.amount), 0)
    );
    const deAntes = centavos(anterior[p.user_id] ?? 0);
    return {
      user_id: p.user_id,
      pct: p.pct,
      direito,
      retirado,
      anterior: deAntes,
      falta: centavos(deAntes + direito - retirado),
    };
  });
  return {
    socios,
    lucroDoAno: centavos(meses.filter((m) => m.lucro > 0).reduce((t, m) => t + m.lucro, 0)),
    prejuizoDoAno: centavos(meses.filter((m) => m.lucro < 0).reduce((t, m) => t - m.lucro, 0)),
    reservaDoAno: centavos(meses.reduce((t, m) => t + m.reserva, 0)),
  };
}

export type SocioNoMes = {
  user_id: string;
  pct: number;
  /** Quanto coube a ele neste mês (zero se o mês fechou com prejuízo). */
  coube: number;
  /** Retiradas com data neste mês. */
  retirouNoMes: number;
  /**
   * O que ainda tem pra retirar no fim deste mês: o saldo dos anos
   * anteriores, mais tudo que coube de janeiro até aqui, menos tudo que
   * retirou até aqui. Negativo = tirou a mais. Acumula porque a retirada de
   * um mês costuma sair no começo do seguinte (C39) — e a de dezembro, em
   * janeiro (C42).
   */
  saldo: number;
};

export function resumoDoMes(
  meses: MesDividido[],
  mes: string,
  partes: Parte[],
  retiradas: { user_id: string; amount: number; taken_on: string }[],
  /** O que ficou de anos anteriores (C42): o que coube menos o que foi retirado. */
  anterior: Record<string, number> = {}
): { dividido: MesDividido | null; socios: SocioNoMes[] } {
  const chave = mes.slice(0, 7);
  const dividido = meses.find((m) => m.mes.slice(0, 7) === chave) ?? null;
  const ateAqui = meses.filter((m) => m.mes.slice(0, 7) <= chave);
  const socios = partes.map((p) => {
    const dele = retiradas.filter((r) => r.user_id === p.user_id);
    const soma = (lista: typeof dele) => centavos(lista.reduce((t, r) => t + Number(r.amount), 0));
    const direito = centavos(ateAqui.reduce((t, m) => t + (m.partes[p.user_id] ?? 0), 0));
    return {
      user_id: p.user_id,
      pct: p.pct,
      coube: dividido?.partes[p.user_id] ?? 0,
      retirouNoMes: soma(dele.filter((r) => r.taken_on.slice(0, 7) === chave)),
      saldo: centavos(
        (anterior[p.user_id] ?? 0) + direito - soma(dele.filter((r) => r.taken_on.slice(0, 7) <= chave))
      ),
    };
  });
  return { dividido, socios };
}

/**
 * Os meses de um resumo mensal (monthly_summary) já divididos, somando a
 * empresa inteira. Só os meses com movimento.
 */
export function dividirResumo(
  summary: { month: string; user_id: string; income: number; expense: number; investment: number }[],
  ids: string[],
  reservaPct: number,
  partes: Parte[]
): MesDividido[] {
  const porMes = new Map<string, { faturou: number; gastou: number }>();
  for (const row of summary) {
    if (!ids.includes(row.user_id)) continue;
    const mes = `${row.month.slice(0, 7)}-01`;
    const m = porMes.get(mes) ?? { faturou: 0, gastou: 0 };
    m.faturou += Number(row.income);
    // Aporte não entra (C47): sai da reserva, que já foi separada do lucro.
    m.gastou += Number(row.expense);
    porMes.set(mes, m);
  }
  return Array.from(porMes.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([mes, m]) => dividirMes(mes, m.faturou, m.gastou, reservaPct, partes));
}

/**
 * O que cada sócio ainda tinha pra retirar no fim do ano anterior (C42):
 * tudo que coube antes de janeiro menos tudo que retirou antes de janeiro.
 * Usa a divisão e a reserva de hoje pros meses antigos.
 */
export function saldoAnterior(
  mesesAntes: MesDividido[],
  partes: Parte[],
  retiradasAntes: { user_id: string; amount: number }[]
): Record<string, number> {
  const saldo: Record<string, number> = {};
  for (const p of partes) {
    const coube = mesesAntes.reduce((t, m) => t + (m.partes[p.user_id] ?? 0), 0);
    const retirou = retiradasAntes
      .filter((r) => r.user_id === p.user_id)
      .reduce((t, r) => t + Number(r.amount), 0);
    saldo[p.user_id] = centavos(coube - retirou);
  }
  return saldo;
}
