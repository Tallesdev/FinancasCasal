import type { Investment, InvestmentAsset, InvestmentInWindowRow } from "./types";

/**
 * A carteira da empresa (C47). Tudo aqui é conta pura, sem banco.
 *
 * Regras (combinadas com o Talles em 20/12):
 *  - A meta de investimento é a reserva do lucro (households.reserve_pct,
 *    hoje 10%): a reserva acumulada é o quanto a empresa devia ter investido.
 *  - O % de cada ativo é o PESO na carteira (CDB 30%, Tesouro 30%…).
 *  - A meta em reais de cada ativo = peso × base, e a base é a reserva
 *    acumulada (ou o já investido, se a empresa investiu além dela).
 *  - Aporte não diminui o lucro: sai da reserva, que já foi separada.
 */

const centavos = (v: number) => Math.round(v * 100) / 100;

export type LinhaDoAtivo = {
  ativo: InvestmentAsset;
  investido: number;
  /** Quanto do total investido está neste ativo (0 a 100). */
  pctReal: number;
  /** Quanto devia ter neste ativo, em reais. Arquivado: zero. */
  meta: number;
  /** Quanto falta pôr pra chegar na meta. Negativo = passou da meta. */
  falta: number;
};

export type Carteira = {
  investido: number;
  reserva: number;
  /** Reserva menos o investido. Negativo = investiu além da reserva. */
  faltaInvestir: number;
  /** Sobre o que as metas em reais são calculadas. */
  base: number;
  /** Soma dos pesos dos ativos em uso (devia dar 100). */
  somaMetas: number;
  /** Ativos em uso, mais os arquivados que ainda têm dinheiro. */
  ativos: LinhaDoAtivo[];
  /** Aportes sem ativo (antigos), agrupados pelo nome. */
  semAtivo: { nome: string; investido: number }[];
};

/**
 * @param ocorrencias aportes até hoje, como public.investments_in_window
 *   devolve (aporte mensal vira uma linha por mês).
 * @param ids os sócios: só o dinheiro da empresa entra.
 */
export function montarCarteira(
  ativos: InvestmentAsset[],
  investments: Investment[],
  ocorrencias: InvestmentInWindowRow[],
  reserva: number,
  ids: string[]
): Carteira {
  const ativoDoAporte = new Map(investments.map((i) => [i.id, i.asset_id ?? null]));
  const porAtivo = new Map<string, number>();
  const semAtivo = new Map<string, number>();
  let investido = 0;

  for (const o of ocorrencias) {
    if (!ids.includes(o.user_id)) continue;
    const valor = Number(o.amount);
    investido += valor;
    const ativoId = ativoDoAporte.get(o.investment_id) ?? null;
    if (ativoId && ativos.some((a) => a.id === ativoId)) {
      porAtivo.set(ativoId, (porAtivo.get(ativoId) ?? 0) + valor);
    } else {
      const nome = o.name || o.asset_type || "Sem destino";
      semAtivo.set(nome, (semAtivo.get(nome) ?? 0) + valor);
    }
  }

  investido = centavos(investido);
  reserva = centavos(reserva);
  const base = Math.max(reserva, investido);
  const emUso = ativos.filter((a) => !a.archived);
  const somaMetas = centavos(emUso.reduce((t, a) => t + Number(a.target_pct), 0));

  const linhas: LinhaDoAtivo[] = ativos
    .filter((a) => !a.archived || (porAtivo.get(a.id) ?? 0) > 0)
    .map((ativo) => {
      const valor = centavos(porAtivo.get(ativo.id) ?? 0);
      const meta = ativo.archived ? 0 : centavos((base * Number(ativo.target_pct)) / 100);
      return {
        ativo,
        investido: valor,
        pctReal: investido > 0 ? centavos((valor / investido) * 100) : 0,
        meta,
        falta: centavos(meta - valor),
      };
    })
    // Os em uso primeiro, do maior peso pro menor; arquivados no fim.
    .sort(
      (a, b) =>
        Number(a.ativo.archived) - Number(b.ativo.archived) ||
        Number(b.ativo.target_pct) - Number(a.ativo.target_pct) ||
        a.ativo.name.localeCompare(b.ativo.name)
    );

  return {
    investido,
    reserva,
    faltaInvestir: centavos(reserva - investido),
    base,
    somaMetas,
    ativos: linhas,
    semAtivo: Array.from(semAtivo, ([nome, valor]) => ({ nome, investido: centavos(valor) })).sort(
      (a, b) => b.investido - a.investido
    ),
  };
}

/** "30" / "12,5" → 12.5. Nulo se não for um peso válido (0 a 100). */
export function lerPeso(bruto: string): number | null {
  const s = bruto.trim().replace("%", "").replace(",", ".");
  if (!s) return 0;
  const v = Number(s);
  if (!Number.isFinite(v) || v < 0 || v > 100) return null;
  return centavos(v);
}
