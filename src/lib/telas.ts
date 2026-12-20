import type { SupabaseClient } from "@supabase/supabase-js";
import { firstDayOfMonth, yearRange } from "./format";
import type {
  BankAccount,
  Card,
  Category,
  CategoryRankingRow,
  Expense,
  ExpenseOccurrence,
  Helper,
  HelperDay,
  HelperPayment,
  Income,
  IncomeReceived,
  Investment,
  InvestmentAsset,
  InvestmentInWindowRow,
  MonthlySummaryRow,
  ProfitShare,
  Receipt,
  Settlement,
  Withdrawal,
} from "./types";

/* =====================================================================
   O que cada tela principal busca no banco (FASE_F.md, F8.6).

   Fica fora das telas pra servir a dois: a própria tela, e o pré-carregamento
   (components/PreCarregar.tsx), que busca as outras abas por trás logo que o
   app abre. Assim a primeira visita a cada aba também já abre pronta.

   Cada função devolve o que a tela guarda (lib/guardado.ts), ou null se a
   consulta principal falhou.
   ===================================================================== */

// --------------------------------------------------------------- Início

/** O mês do Início. */
export type MesGuardado = {
  summary: MonthlySummaryRow[];
  occurrences: ExpenseOccurrence[];
  incomes: Income[];
  /** Nulo = migração 014 não rodou (ou não é empresa): volta o saldo acumulado. */
  recebidos: IncomeReceived[] | null;
  retiradas: Withdrawal[];
  pagoDoBolso: number;
  acertos: Settlement[];
};

export async function buscarInicioMes(
  supabase: SupabaseClient,
  { month, empresa }: { month: string; empresa: boolean }
): Promise<MesGuardado | null> {
  // Desde uma época bem antiga até o mês visto: o gráfico só usa os
  // últimos 6 meses, mas o saldo acumulado precisa de tudo que já foi
  // lançado. Cada linha é limitada pela própria data do lançamento, então
  // isso não pesa a consulta.
  const from = "2000-01-01";

  // Tudo numa ida só ao banco (antes a empresa fazia duas, uma depois da
  // outra, antes da do "pago do bolso").
  const [
    summaryResult,
    occurrencesResult,
    incomesResult,
    recebidosResult,
    retiradasResult,
    bolsoResult,
    acertosResult,
  ] = await Promise.all([
    supabase.rpc("monthly_summary", { p_from: from, p_to: month }),
    supabase.rpc("expense_occurrences", { p_from: month, p_to: month }),
    empresa ? supabase.from("incomes").select("*") : null,
    empresa ? supabase.from("income_received").select("*") : null,
    // Retiradas saem do caixa (migração 015; sem ela, fica zero).
    empresa ? supabase.from("withdrawals").select("amount, taken_on") : null,
    // Acerto (migração 016): o caixa é a conta da empresa, então gasto pago
    // do bolso de um sócio não sai dele, e acerto com a empresa entra ou
    // sai. Sem a 016, estas duas dão erro e o caixa fica como antes.
    empresa ? supabase.from("expenses").select("id, start_date").not("paid_by", "is", null) : null,
    empresa ? supabase.from("settlements").select("from_user, to_user, amount, paid_on") : null,
  ]);

  // Pago do bolso: só dá pra somar depois de saber desde quando buscar.
  let pagoDoBolso = 0;
  const doBolso = bolsoResult && !bolsoResult.error ? (bolsoResult.data ?? []) : [];
  if (doBolso.length) {
    const ids = new Set(doBolso.map((e) => e.id as string));
    const inicio = doBolso.map((e) => e.start_date as string).sort()[0];
    const { data } = await supabase.rpc("expense_occurrences", {
      p_from: firstDayOfMonth(inicio),
      p_to: month,
    });
    pagoDoBolso = ((data ?? []) as ExpenseOccurrence[])
      .filter((o) => ids.has(o.expense_id))
      .reduce((t, o) => t + Number(o.amount), 0);
  }

  if (summaryResult.error || occurrencesResult.error) return null;

  return {
    summary: summaryResult.data as MonthlySummaryRow[],
    occurrences: occurrencesResult.data as ExpenseOccurrence[],
    incomes: (incomesResult?.data ?? []) as Income[],
    recebidos:
      recebidosResult && !recebidosResult.error
        ? ((recebidosResult.data ?? []) as IncomeReceived[])
        : null,
    retiradas:
      retiradasResult && !retiradasResult.error ? ((retiradasResult.data ?? []) as Withdrawal[]) : [],
    pagoDoBolso,
    acertos: acertosResult && !acertosResult.error ? ((acertosResult.data ?? []) as Settlement[]) : [],
  };
}

/** Cartões e categorias do Início, que mudam pouco. */
export type BaseGuardada = { cards: Card[]; categories: Category[] };

export async function buscarInicioBase(
  supabase: SupabaseClient,
  meId: string
): Promise<BaseGuardada> {
  const [cardsResult, categoriesResult] = await Promise.all([
    supabase
      .from("cards")
      .select("*")
      .eq("user_id", meId)
      .eq("archived", false)
      .order("name"),
    supabase.from("categories").select("*"),
  ]);
  return {
    cards: (cardsResult.data ?? []) as Card[],
    categories: (categoriesResult.data ?? []) as Category[],
  };
}

// --------------------------------------------------------------- Gastos

export type GastosGuardados = {
  occurrences: ExpenseOccurrence[];
  expenses: Record<string, Expense>;
  categories: Category[];
  cards: Card[];
  accounts: BankAccount[];
  /** Recibos por gasto — pro clipe na lista e pra abrir na edição. */
  recibosPorGasto: Record<string, Receipt[]>;
};

export async function buscarGastos(
  supabase: SupabaseClient,
  {
    month,
    meId,
    empresa,
    recibos,
  }: { month: string; meId: string; empresa: boolean; recibos: boolean }
): Promise<GastosGuardados | null> {
  // Família: recibos só os meus. Empresa: os dos sócios também (migração
  // 018), pra o clipe aparecer no gasto de quem quer que tenha lançado.
  let recibosConsulta = supabase
    .from("receipts")
    .select("id, expense_id, mime_type, size_bytes, occurred_on, notes, uploaded_at, created_at")
    .not("expense_id", "is", null)
    .not("uploaded_at", "is", null);
  if (!empresa) recibosConsulta = recibosConsulta.eq("user_id", meId);

  const [
    occurrencesResult,
    expensesResult,
    categoriesResult,
    cardsResult,
    accountsResult,
    recibosResult,
  ] = await Promise.all([
    // A lista do mês vem da projeção, não da tabela crua: assim os fixos
    // aparecem no mês certo e o parcelado sabe que parcela é.
    supabase.rpc("expense_occurrences", { p_from: month, p_to: month }),
    supabase.from("expenses").select("*"),
    supabase.from("categories").select("*"),
    // Sem filtro de dono: quem decide é a RLS. Na família cartão e conta
    // são privados (voltam só os meus); na empresa voltam os dos sócios,
    // porque a conta da empresa está no nome de um deles (migração 011).
    supabase.from("cards").select("*"),
    supabase.from("bank_accounts").select("*").eq("archived", false).order("name"),
    // Junto com o resto (antes era uma segunda ida ao banco, depois).
    recibos ? recibosConsulta : null,
  ]);

  if (occurrencesResult.error) return null;

  const expenses: Record<string, Expense> = {};
  for (const row of (expensesResult.data ?? []) as Expense[]) expenses[row.id] = row;

  const recibosPorGasto: Record<string, Receipt[]> = {};
  for (const r of (recibosResult?.data ?? []) as Receipt[]) {
    (recibosPorGasto[r.expense_id!] ??= []).push(r);
  }

  return {
    occurrences: occurrencesResult.data as ExpenseOccurrence[],
    expenses,
    categories: (categoriesResult.data ?? []) as Category[],
    cards: (cardsResult.data ?? []) as Card[],
    accounts: (accountsResult.data ?? []) as BankAccount[],
    recibosPorGasto,
  };
}

// ------------------------------------------------------ Renda / Recebidos

export type RecebidosGuardados = {
  recebidos: IncomeReceived[];
  /** Falso enquanto a migração 014 não roda: some tudo que depende de "recebido". */
  recebidosOk: boolean;
};

export async function buscarRecebidos(
  supabase: SupabaseClient,
  empresa: boolean
): Promise<RecebidosGuardados> {
  if (!empresa) return { recebidos: [], recebidosOk: false };
  const { data, error } = await supabase.from("income_received").select("*");
  return {
    recebidos: error ? [] : ((data ?? []) as IncomeReceived[]),
    recebidosOk: !error,
  };
}

export type RendaGuardada = RecebidosGuardados & {
  incomes: Income[];
  /** Comprovantes por recebimento (C26, migração 022). Só na empresa. */
  recibosPorRecebimento?: Record<string, Receipt[]>;
};

export async function buscarRenda(
  supabase: SupabaseClient,
  empresa: boolean,
  recibos = false
): Promise<RendaGuardada | null> {
  const [{ data, error }, marcados, recibosResult] = await Promise.all([
    supabase.from("incomes").select("*").order("start_date", { ascending: false }),
    buscarRecebidos(supabase, empresa),
    // Empresa: os dos sócios também (a RLS da 018 decide), igual aos gastos.
    empresa && recibos
      ? supabase
          .from("receipts")
          .select("id, expense_id, income_id, mime_type, size_bytes, occurred_on, notes, uploaded_at, created_at")
          .not("income_id", "is", null)
          .not("uploaded_at", "is", null)
      : null,
  ]);
  if (error) return null;

  // Sem a 022 a consulta falha; os recebimentos seguem aparecendo sem o clipe.
  const recibosPorRecebimento: Record<string, Receipt[]> = {};
  for (const r of (recibosResult?.data ?? []) as Receipt[]) {
    (recibosPorRecebimento[r.income_id!] ??= []).push(r);
  }
  return { incomes: data as Income[], ...marcados, recibosPorRecebimento };
}

// ---------------------------------------------------------- Investimentos

export async function buscarInvestimentos(
  supabase: SupabaseClient
): Promise<Investment[] | null> {
  const { data, error } = await supabase
    .from("investments")
    .select("*")
    .order("start_date", { ascending: false });
  return error ? null : (data as Investment[]);
}

/** Tela Investimentos da empresa (C47). */
export type InvestimentosDaEmpresaGuardado = {
  investments: Investment[];
  /** Nulo enquanto a migração 026 não roda. */
  ativos: InvestmentAsset[] | null;
  /** Os aportes até hoje, um por mês nos mensais. */
  ocorrencias: InvestmentInWindowRow[];
};

export async function buscarInvestimentosDaEmpresa(
  supabase: SupabaseClient,
  hoje: string
): Promise<InvestimentosDaEmpresaGuardado | null> {
  const [lista, ativos, ocorrencias] = await Promise.all([
    supabase.from("investments").select("*").order("start_date", { ascending: false }),
    // Cria a lista inicial (CDB, Tesouro…) na primeira visita da empresa.
    supabase.rpc("investment_assets_padrao"),
    supabase.rpc("investments_in_window", { p_from: INICIO_DO_LUCRO, p_to: hoje }),
  ]);
  if (lista.error || ocorrencias.error) return null;
  return {
    investments: lista.data as Investment[],
    ativos: ativos.error ? null : ((ativos.data ?? []) as InvestmentAsset[]),
    ocorrencias: (ocorrencias.data ?? []) as InvestmentInWindowRow[],
  };
}

// --------------------------------------------------- Ajudantes (empresa)

export type AjudantesGuardado = {
  /** Falso enquanto a migração 027 não roda. */
  pronto: boolean;
  diaria: number;
  diaDoPagamento: number;
  /** Nome e CNPJ que saem no recibo. Nulo = o nome da empresa no app. */
  nomeNoRecibo: string | null;
  cnpjNoRecibo: string | null;
  ajudantes: Helper[];
  /** Os dias do ciclo pedido. */
  dias: HelperDay[];
  pagamentos: HelperPayment[];
  contas: BankAccount[];
};

/** Tela Ajudantes (C48): o cadastro, o ciclo de `inicio` a `fim` e os pagamentos dele. */
export async function buscarAjudantes(
  supabase: SupabaseClient,
  inicio: string,
  fim: string
): Promise<AjudantesGuardado | null> {
  const [casa, ajudantes, dias, pagamentos, contas] = await Promise.all([
    supabase
      .from("households")
      .select("helper_day_rate, helper_cycle_day, helper_receipt_name, helper_receipt_doc")
      .maybeSingle(),
    supabase.from("helpers").select("*").order("name"),
    supabase
      .from("helper_days")
      .select("*")
      .gte("work_date", inicio)
      .lte("work_date", fim)
      .order("work_date"),
    supabase.from("helper_payments").select("*").eq("cycle_start", inicio),
    supabase.from("bank_accounts").select("*").eq("archived", false).order("name"),
  ]);
  // Sem a 027 as tabelas não existem: a tela avisa em vez de quebrar.
  const pronto = !casa.error && !ajudantes.error && !dias.error && !pagamentos.error;
  if (!pronto && !ajudantes.error?.code?.startsWith("PGRST") && !casa.error) return null;
  return {
    pronto,
    diaria: pronto ? Number(casa.data?.helper_day_rate ?? 150) : 150,
    diaDoPagamento: pronto ? Number(casa.data?.helper_cycle_day ?? 5) : 5,
    nomeNoRecibo: pronto ? ((casa.data?.helper_receipt_name as string | null) ?? null) : null,
    cnpjNoRecibo: pronto ? ((casa.data?.helper_receipt_doc as string | null) ?? null) : null,
    ajudantes: pronto ? ((ajudantes.data ?? []) as Helper[]) : [],
    dias: pronto ? ((dias.data ?? []) as HelperDay[]) : [],
    pagamentos: pronto ? ((pagamentos.data ?? []) as HelperPayment[]) : [],
    contas: contas.error ? [] : ((contas.data ?? []) as BankAccount[]),
  };
}

// ------------------------------------------------------------- Relatórios

export type RelatorioGuardado = {
  summary: MonthlySummaryRow[];
  ranking: CategoryRankingRow[];
};

export async function buscarRelatorio(
  supabase: SupabaseClient,
  year: number
): Promise<RelatorioGuardado | null> {
  const { from, to } = yearRange(year);
  const [summaryResult, rankingResult] = await Promise.all([
    supabase.rpc("monthly_summary", { p_from: from, p_to: to }),
    supabase.rpc("category_ranking", { p_from: from, p_to: to }),
  ]);
  if (summaryResult.error || rankingResult.error) return null;
  return {
    summary: summaryResult.data as MonthlySummaryRow[],
    ranking: rankingResult.data as CategoryRankingRow[],
  };
}

// ------------------------------------------------------- Lucro (empresa)

export type LucroGuardado = {
  summary: MonthlySummaryRow[];
  /** Falso enquanto a migração 015 não roda. */
  pronto: boolean;
  salvas: ProfitShare[];
  reservaPct: number;
  retiradas: Withdrawal[];
  /**
   * Anos anteriores (C42): o resumo mensal de antes de janeiro e as
   * retiradas de antes de janeiro, pro "falta retirar" atravessar o ano —
   * o lucro de dezembro costuma ser retirado em janeiro.
   */
  anterior?: { summary: MonthlySummaryRow[]; retiradas: { user_id: string; amount: number }[] };
  /**
   * Recebimentos e o que já entrou (C44): pro "lucro já recebido", que conta
   * só o faturado que já caiu na conta.
   */
  incomes?: Income[];
  recebidos?: IncomeReceived[];
};

/** Desde quando somar o lucro de anos anteriores (o app nasceu em 2026). */
const INICIO_DO_LUCRO = "2025-01-01";

export async function buscarLucro(
  supabase: SupabaseClient,
  ano: number
): Promise<LucroGuardado | null> {
  const { from } = yearRange(ano);
  const [resumo, partes, casa, saques, resumoAntes, saquesAntes, entradas, entrou] = await Promise.all([
    supabase.rpc("monthly_summary", { p_from: from, p_to: `${ano}-12-31` }),
    supabase.from("profit_shares").select("*"),
    supabase.from("households").select("reserve_pct").maybeSingle(),
    supabase
      .from("withdrawals")
      .select("*")
      .gte("taken_on", from)
      .lte("taken_on", `${ano}-12-31`)
      .order("taken_on", { ascending: false }),
    supabase.rpc("monthly_summary", { p_from: INICIO_DO_LUCRO, p_to: `${ano - 1}-12-31` }),
    supabase.from("withdrawals").select("user_id, amount").lt("taken_on", from),
    supabase.from("incomes").select("*"),
    supabase
      .from("income_received")
      .select("*")
      .gte("month", from)
      .lte("month", `${ano}-12-31`),
  ]);
  if (resumo.error) return null;
  const pronto = !partes.error && !casa.error && !saques.error;
  return {
    summary: resumo.data as MonthlySummaryRow[],
    pronto,
    salvas: pronto ? ((partes.data ?? []) as ProfitShare[]) : [],
    reservaPct: pronto ? Number(casa.data?.reserve_pct ?? 0) : 0,
    retiradas: pronto ? ((saques.data ?? []) as Withdrawal[]) : [],
    anterior:
      pronto && !resumoAntes.error && !saquesAntes.error
        ? {
            summary: (resumoAntes.data ?? []) as MonthlySummaryRow[],
            retiradas: (saquesAntes.data ?? []) as { user_id: string; amount: number }[],
          }
        : undefined,
    ...(entradas.error || entrou.error
      ? {}
      : {
          incomes: (entradas.data ?? []) as Income[],
          recebidos: (entrou.data ?? []) as IncomeReceived[],
        }),
  };
}

// ---------------------------------- Lucro por cliente (Relatórios, empresa)

export type GastoComCliente = {
  expense_id: string;
  /** Quem lançou: só ele corrige o cliente do gasto (C33). */
  user_id?: string;
  client: string | null;
  amount: number;
  description: string;
  month: string;
};

export type LucroPorClienteGuardado = { incomes: Income[]; gastos: GastoComCliente[] };

/** `ids`: os sócios — a empresa inteira, como na tela Lucro. */
export async function buscarLucroPorCliente(
  supabase: SupabaseClient,
  ano: number,
  ids: string[]
): Promise<LucroPorClienteGuardado | null> {
  const [incomesResult, expensesResult, ocorrenciasResult] = await Promise.all([
    supabase.from("incomes").select("*"),
    supabase.from("expenses").select("id, user_id, client"),
    supabase.rpc("expense_occurrences", { p_from: `${ano}-01-01`, p_to: `${ano}-12-31` }),
  ]);
  if (incomesResult.error || expensesResult.error || ocorrenciasResult.error) return null;
  const gastosDaEmpresa = new Map(
    ((expensesResult.data ?? []) as { id: string; user_id: string; client: string | null }[])
      .filter((e) => ids.includes(e.user_id))
      .map((e) => [e.id, e])
  );
  return {
    incomes: ((incomesResult.data ?? []) as Income[]).filter((i) => ids.includes(i.user_id)),
    gastos: ((ocorrenciasResult.data ?? []) as ExpenseOccurrence[])
      .filter((o) => gastosDaEmpresa.has(o.expense_id))
      .map((o) => ({
        expense_id: o.expense_id,
        user_id: gastosDaEmpresa.get(o.expense_id)!.user_id,
        client: gastosDaEmpresa.get(o.expense_id)!.client ?? null,
        amount: Number(o.amount),
        description: o.description,
        month: o.month,
      })),
  };
}
