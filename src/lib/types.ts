/** Migração 020 trouxe dinheiro, boleto e cheque. */
export type PaymentMethod = "pix" | "card" | "cash" | "boleto" | "check";
export type ExpenseKind = "variable" | "fixed_recurring" | "fixed_installment";
export type EntryKind = "one_time" | "recurring";

/** Quem estamos olhando: só eu, ou nós dois somados. */
export type Scope = "me" | "us";

export type Profile = {
  id: string;
  household_id: string | null;
  display_name: string;
  /** Cor de identidade, escolhida pela própria pessoa (hex da PALETTE). */
  color: string;
  /** Cartão que define o mês desta pessoa. Nulo = mês do calendário. */
  anchor_card_id: string | null;
  /** Versão dos termos aceita no cadastro. Nulo em conta anterior à 008. */
  terms_version?: string | null;
  terms_accepted_at?: string | null;
  /** Quando declarou ter 18+. A data de nascimento em si não é guardada. */
  adult_declared_at?: string | null;
  /** Consentimento específico para guardar recibos (dado sensível). Nulo = não deu. */
  receipts_consent_at?: string | null;
  /** Nome de usuário pra entrar sem o e-mail (migração 011). Nulo = só e-mail. */
  username?: string | null;
};

/**
 * Recibo (Fase E). O arquivo mora no R2; a chave dele nunca chega ao
 * navegador — a imagem é pedida por /api/recibos/<id>/arquivo.
 */
export type Receipt = {
  id: string;
  /** Nulo = recibo sem lançamento (estado válido). Gasto OU recebimento, nunca os dois. */
  expense_id: string | null;
  /** Comprovante de um recebimento (migração 022). */
  income_id?: string | null;
  mime_type: string;
  size_bytes: number | null;
  /** A data do lançamento, não a do envio. */
  occurred_on: string;
  notes: string | null;
  /** Nulo = envio não concluído. */
  uploaded_at: string | null;
  created_at: string;
};

/** Sugestão da leitura por IA. Nada disso é salvo sem a pessoa confirmar. */
export type ReciboLido = {
  description: string | null;
  amount: number | null;
  date: string | null;
  category_name: string | null;
  /** Só no comprovante de recebimento: quem pagou. */
  client: string | null;
  /** Só no comprovante de recebimento: como pagou. */
  payment_method: PaymentMethod | null;
};

/** Uma importação de planilha. Apagar esta linha apaga, por cascade, tudo o que veio dela. */
export type Import = {
  id: string;
  user_id: string;
  file_name: string;
  row_count: number;
  created_at: string;
};

export type Card = {
  id: string;
  user_id: string;
  name: string;
  closing_day: number | null;
  due_day: number | null;
  color: string | null;
  archived: boolean;
  /** Conta que paga a fatura deste cartão. Opcional. */
  bank_account_id: string | null;
};

export type Category = {
  id: string;
  user_id: string;
  name: string;
  color: string;
  archived: boolean;
};

export type Income = {
  id: string;
  user_id: string;
  source: string;
  amount: number;
  kind: EntryKind;
  start_date: string;
  end_date: string | null;
  notes: string | null;
  /** Migração 014. Preenchido = parcelado: amount é o valor da PARCELA. */
  installments_total?: number | null;
  /** Migração 014. Cliente do recebimento (empresa). */
  client?: string | null;
  /** Migração 016. Onde caiu: nulo = conta da empresa; id = conta pessoal do sócio. */
  received_into?: string | null;
  /** Migração 020. Como o cliente pagou. Nulo = não informado. */
  payment_method?: PaymentMethod | null;
  /** Orçamento (app JJ Orçamentos) que virou este recebimento (migração 023). */
  quote_id?: string | null;
  /** Número do orçamento pra mostrar ("0040-R1"). */
  quote_number?: string | null;
};

/** Migração 014: parcela (ou mês) de um recebimento que já entrou. */
export type IncomeReceived = {
  income_id: string;
  /** Mês da parcela, sempre dia 1. */
  month: string;
  /** Dia em que o dinheiro caiu: é o que conta pro caixa. */
  received_on: string;
  marked_by: string | null;
};

export type Expense = {
  id: string;
  user_id: string;
  payment_method: PaymentMethod;
  kind: ExpenseKind;
  card_id: string | null;
  category_id: string | null;
  description: string;
  amount: number;
  start_date: string;
  end_date: string | null;
  installments_total: number | null;
  notes: string | null;
  /** Só no Pix: de qual conta o dinheiro saiu. É o que faz o Pix entrar
      no ciclo de fatura do cartão daquela conta. */
  bank_account_id: string | null;
  /** Migração 014. Cliente/serviço a que o gasto pertence (empresa). */
  client?: string | null;
  /** Migração 016. Quem pagou: nulo = conta da empresa; id = bolso do sócio. */
  paid_by?: string | null;
};

/** Migração 025: parcela de um parcelado paga antes da hora (C38). */
export type InstallmentAdvance = {
  id: string;
  expense_id: string;
  user_id: string;
  installment_number: number;
  paid_on: string;
  amount: number;
  created_at: string;
};

export type Investment = {
  id: string;
  user_id: string;
  name: string;
  asset_type: string;
  amount: number;
  kind: EntryKind;
  start_date: string;
  end_date: string | null;
  notes: string | null;
  /** Ativo da empresa (migração 026). Nulo nos antigos e no pessoal. */
  asset_id?: string | null;
};

/** Destino do dinheiro da empresa: CDB, Tesouro… (migração 026, C47). */
export type InvestmentAsset = {
  id: string;
  household_id: string;
  name: string;
  category: string;
  /** Peso-meta na carteira, de 0 a 100. */
  target_pct: number;
  archived: boolean;
};

/** Ajudante da empresa (migração 027, C48). Não é usuário do app. */
export type Helper = {
  id: string;
  household_id: string;
  name: string;
  document: string | null;
  pix: string | null;
  /** Diária própria. Nulo = a da empresa. */
  day_rate: number | null;
  active: boolean;
};

/** Um dia trabalhado: diária ou meia diária. */
export type HelperDay = {
  id: string;
  household_id: string;
  helper_id: string;
  work_date: string;
  kind: "full" | "half";
  amount: number;
  description: string | null;
  /** Preenchido quando o ciclo é pago: o dia fica travado. */
  payment_id: string | null;
  created_by: string;
  created_at: string;
};

/** Um ajudante pago num ciclo. Gerou um gasto (expense_id). */
export type HelperPayment = {
  id: string;
  household_id: string;
  helper_id: string;
  cycle_start: string;
  cycle_end: string;
  amount: number;
  paid_on: string;
  expense_id: string;
  paid_by: string;
};

/** Retorno de public.monthly_summary() */
export type MonthlySummaryRow = {
  month: string;
  user_id: string;
  income: number;
  expense: number;
  investment: number;
};

/** Retorno de public.category_ranking() */
export type CategoryRankingRow = {
  user_id: string;
  category_name: string;
  color: string;
  total: number;
  entries: number;
};

export const EXPENSE_KIND_LABEL: Record<ExpenseKind, string> = {
  variable: "Variável",
  fixed_recurring: "Fixo mensal",
  fixed_installment: "Parcelado",
};

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  pix: "Pix",
  card: "Cartão",
  cash: "Dinheiro",
  boleto: "Boleto",
  check: "Cheque",
};

/** Ordem em que as formas aparecem nas telas e nos filtros. */
export const PAYMENT_METHODS: PaymentMethod[] = ["pix", "card", "cash", "boleto", "check"];

/** Formas que tiram dinheiro de uma conta do banco (pede "Saiu de qual conta"). */
export const SAI_DE_CONTA: PaymentMethod[] = ["pix", "boleto", "check"];

/** Retorno de public.expense_occurrences() — um gasto por mês em que ele cai. */
export type ExpenseOccurrence = {
  expense_id: string;
  user_id: string;
  month: string;
  amount: number;
  payment_method: PaymentMethod;
  kind: ExpenseKind;
  card_id: string | null;
  category_id: string | null;
  description: string;
  installment_number: number | null;
  installments_total: number | null;
  /** Migração 025: parcela paga antes da hora (cai no dia em que foi paga). */
  advanced?: boolean;
};

/** Retorno de public.income_occurrences() */
export type IncomeOccurrence = {
  income_id: string;
  user_id: string;
  month: string;
  amount: number;
  source: string;
};

/** Retorno de public.investment_occurrences() */
export type InvestmentOccurrence = {
  investment_id: string;
  user_id: string;
  month: string;
  amount: number;
  name: string;
  asset_type: string;
};

export const ENTRY_KIND_LABEL: Record<EntryKind, string> = {
  one_time: "Avulsa",
  recurring: "Todo mês",
};

/** Conta bancária. Privada, mesma regra do cartão. */
export type BankAccount = {
  id: string;
  user_id: string;
  name: string;
  color: string;
  archived: boolean;
};

/** Retorno de public.card_cycle_bounds() */
export type CycleBounds = {
  cycle_start: string;
  cycle_end: string;
  due_date: string | null;
};

/** Retorno de public.cycle_expense_detail() */
export type CycleExpenseRow = {
  expense_id: string;
  occurred_on: string;
  description: string;
  amount: number;
  payment_method: PaymentMethod;
  kind: ExpenseKind;
  category_id: string | null;
  installment_number: number | null;
  installments_total: number | null;
  /** Migração 025: parcela paga antes da hora (cai no dia em que foi paga). */
  advanced?: boolean;
};

/** Retorno de public.cycle_summary() */
export type CycleSummaryRow = {
  total: number;
  entries: number;
};

/** Retorno de public.income_in_window() — renda projetada por dia. */
export type IncomeInWindowRow = {
  income_id: string;
  user_id: string;
  occurred_on: string;
  amount: number;
  source: string;
};

/** Retorno de public.cycle_category_ranking() — sem user_id: o ciclo já é
    de uma pessoa só, então não existe visão de casal aqui. */
export type CycleCategoryRow = {
  category_name: string;
  color: string;
  total: number;
  entries: number;
};

/** Retorno de public.expenses_in_window() — gasto projetado por dia. */
export type ExpenseInWindowRow = {
  expense_id: string;
  user_id: string;
  occurred_on: string;
  description: string;
  amount: number;
  payment_method: PaymentMethod;
  kind: ExpenseKind;
  card_id: string | null;
  category_id: string | null;
  installment_number: number | null;
  installments_total: number | null;
  /** Migração 025: parcela paga antes da hora (cai no dia em que foi paga). */
  advanced?: boolean;
};

/** Retorno de public.investments_in_window() */
export type InvestmentInWindowRow = {
  investment_id: string;
  user_id: string;
  occurred_on: string;
  amount: number;
  name: string;
  asset_type: string;
};

export type HouseholdKind = "familia" | "empresa";

export const HOUSEHOLD_KIND_LABEL: Record<HouseholdKind, string> = {
  familia: "Família",
  empresa: "Empresa",
};

/** A casa. Nome, cor e tipo são editáveis; qualquer membro muda. */
export type Household = {
  id: string;
  name: string;
  /** Cor do escopo "todos" — identidade da casa, como a pessoa tem a dela. */
  color: string;
  /** "empresa" troca o rótulo do escopo "todos" por "Empresa". */
  kind: HouseholdKind;
};

/** Migração 015: a % de cada sócio no lucro. */
export type ProfitShare = {
  household_id: string;
  user_id: string;
  pct: number;
};

/** Migração 015: retirada de um sócio ("Talles retirou R$ 2.000"). */
export type Withdrawal = {
  id: string;
  household_id: string;
  /** Quem retirou (não quem lançou). */
  user_id: string;
  amount: number;
  taken_on: string;
  notes: string | null;
  created_by: string | null;
};

/** Migração 016: acerto feito entre sócios/empresa. Nulo = conta da empresa. */
export type Settlement = {
  id: string;
  household_id: string;
  from_user: string | null;
  to_user: string | null;
  amount: number;
  paid_on: string;
  notes: string | null;
  created_by: string | null;
};

/** Convite por link (household_invites). O token é o que vai na URL. */
export type HouseholdInvite = {
  id: string;
  household_id: string;
  token: string;
  /** 8 caracteres sem ambiguidade (sem 0/O, 1/I/L). Vai por telefone. */
  code: string | null;
  created_by: string;
  invited_email: string | null;
  status: "pending" | "accepted" | "revoked" | "expired";
  expires_at: string;
  created_at: string;
};

/** Retorno de public.get_invite() — só o que a página do convite mostra. */
export type InviteInfo = {
  household_name: string;
  inviter_name: string;
  inviter_color: string;
  member_count: number;
  expires_at: string;
  email_locked: boolean;
  /** Migração 012. Indefinido enquanto ela não roda: trata como família. */
  household_kind?: HouseholdKind;
};

// ---------------------------------------------------------- Orçamentos (C27, C28)

/** Cliente do app de orçamentos — o mesmo cadastro nos dois apps. */
export type OrcCliente = {
  id: string;
  /** Número do cliente lá (#0012). */
  code: number;
  name: string;
  phone: string | null;
  email: string | null;
  doc: string | null;
  cep: string | null;
  street: string | null;
  number: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  uf: string | null;
  notes: string | null;
  created_at: string;
};

export type OrcClienteInput = Omit<OrcCliente, "id" | "code" | "created_at">;

/** Serviço (ou kit) do catálogo do app de orçamentos. */
export type OrcServico = {
  id: string;
  kind: "servico" | "kit";
  name: string;
  description: string | null;
  unit: string;
  price: number;
  includes: string[];
  active: boolean;
  use_count: number;
};

/** Orçamento aprovado que ainda não virou recebimento. */
export type OrcAprovado = {
  id: string;
  /** "0040" ou "0040-R1". */
  numero: string;
  status: "aprovado" | "executado";
  cliente: string;
  cliente_id: string | null;
  telefone: string | null;
  endereco: string | null;
  data: string;
  itens: string[];
  total: number;
  pagamento: string | null;
};

// ---------------------------------------------------------- Agenda (C29)

export type AppointmentStatus = "marcado" | "feito" | "cancelado";

export const APPOINTMENT_STATUS_LABEL: Record<AppointmentStatus, string> = {
  marcado: "Marcado",
  feito: "Feito",
  cancelado: "Cancelado",
};

export type AppointmentService = { catalog_id: string | null; name: string };

/** Cliente marcado num dia (migração 023). É da empresa: os sócios veem e editam. */
export type Appointment = {
  id: string;
  household_id: string;
  /** Quem marcou. */
  created_by: string;
  /** Quem vai atender. Nulo = qualquer um. */
  assigned_to: string | null;
  date: string;
  /** "HH:MM:SS" ou nulo. */
  start_time: string | null;
  end_time: string | null;
  /** Cliente do app de orçamentos; nulo se foi digitado sem cadastro. */
  client_id: string | null;
  client_name: string;
  client_phone: string | null;
  client_address: string | null;
  services: AppointmentService[];
  /** O geral do que vai ser feito nesse cliente. */
  details: string | null;
  status: AppointmentStatus;
  created_at: string;
  updated_at: string;
};
