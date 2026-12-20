-- =====================================================================
-- Migração 027 — Ajudantes: diárias, recibo e ciclo de pagamento (C48)
--
-- 1. households: valor da diária (R$ 150), dia do pagamento (5) e o nome
--    e o CNPJ que saem no recibo (vazio = o nome da empresa no app).
--    Mudam pela função definir_diarias().
-- 2. helpers: os ajudantes da empresa. Não são usuários do app.
-- 3. helper_payments: um pagamento = um ajudante num ciclo (do dia 5 ao
--    dia 4 seguinte). Cada pagamento gera um gasto da empresa (categoria
--    "Ajudantes"), pra entrar no lucro e no caixa. Apagar o gasto em
--    Gastos desfaz o pagamento (cascata).
-- 4. helper_days: cada dia trabalhado: diária ou meia diária, o valor
--    (com override) e a descrição. Dia pago fica travado.
-- 5. pagar_ciclo() / desfazer_pagamento(): o pagamento é feito só pelo
--    servidor, que soma os dias, cria o gasto e trava os dias de uma vez.
--
-- Seguro num banco com dados: só cria coisa nova.
-- =====================================================================

-- ---------------------------------------------------------------- 1
alter table public.households
  add column if not exists helper_day_rate numeric(10, 2) not null default 150
    check (helper_day_rate > 0),
  add column if not exists helper_cycle_day smallint not null default 5
    check (helper_cycle_day between 1 and 28),
  add column if not exists helper_receipt_name text
    check (char_length(helper_receipt_name) <= 120),
  add column if not exists helper_receipt_doc text
    check (char_length(helper_receipt_doc) <= 30);

create or replace function public.definir_diarias(
  p_valor numeric,
  p_dia   int,
  p_nome  text default null,
  p_cnpj  text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.my_household_id() is null or not public.minha_casa_e_empresa() then
    raise exception 'Ajudantes são só da empresa.';
  end if;
  if p_valor is null or p_valor <= 0 or p_valor > 100000 then
    raise exception 'Informe o valor da diária.';
  end if;
  if p_dia is null or p_dia < 1 or p_dia > 28 then
    raise exception 'O dia do pagamento vai de 1 a 28.';
  end if;
  if char_length(btrim(coalesce(p_nome, ''))) > 120 or char_length(btrim(coalesce(p_cnpj, ''))) > 30 then
    raise exception 'Nome ou CNPJ do recibo comprido demais.';
  end if;
  update public.households
    set helper_day_rate = round(p_valor, 2),
        helper_cycle_day = p_dia,
        helper_receipt_name = nullif(btrim(p_nome), ''),
        helper_receipt_doc = nullif(btrim(p_cnpj), '')
    where id = public.my_household_id();
end;
$$;

revoke all on function public.definir_diarias(numeric, int, text, text) from public, anon;
grant execute on function public.definir_diarias(numeric, int, text, text) to authenticated;

-- ---------------------------------------------------------------- 2
create table if not exists public.helpers (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null default public.my_household_id()
    references public.households(id) on delete cascade,
  name          text not null check (char_length(btrim(name)) between 1 and 80),
  -- CPF/RG e Pix: opcionais, saem no recibo.
  document      text check (char_length(document) <= 30),
  pix           text check (char_length(pix) <= 120),
  -- Diária própria deste ajudante. Nulo = a da empresa.
  day_rate      numeric(10, 2) check (day_rate is null or day_rate > 0),
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create unique index if not exists helpers_nome_idx
  on public.helpers (household_id, lower(btrim(name)));

create or replace function public.helpers_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    new.updated_at := now();
    new.household_id := old.household_id;
  end if;
  new.name := btrim(new.name);
  return new;
end;
$$;

drop trigger if exists helpers_touch on public.helpers;
create trigger helpers_touch
  before insert or update on public.helpers
  for each row execute function public.helpers_touch();

alter table public.helpers enable row level security;

drop policy if exists helpers_da_casa on public.helpers;
create policy helpers_da_casa on public.helpers
  for all to authenticated
  using (household_id = (select public.my_household_id()))
  with check (
    household_id = (select public.my_household_id())
    and (select public.minha_casa_e_empresa())
  );

revoke all on public.helpers from anon;

-- ---------------------------------------------------------------- 3
create table if not exists public.helper_payments (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households(id) on delete cascade,
  helper_id     uuid not null references public.helpers(id) on delete restrict,
  cycle_start   date not null,
  cycle_end     date not null check (cycle_end >= cycle_start),
  amount        numeric(12, 2) not null check (amount > 0),
  paid_on       date not null,
  -- O gasto gerado. Apagar o gasto desfaz o pagamento.
  expense_id    uuid not null references public.expenses(id) on delete cascade,
  paid_by       uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at    timestamptz not null default now(),
  unique (helper_id, cycle_start)
);

create index if not exists helper_payments_casa_idx on public.helper_payments (household_id, cycle_start);
create index if not exists helper_payments_expense_idx on public.helper_payments (expense_id);

alter table public.helper_payments enable row level security;

-- Ler: a empresa toda. Escrever: só pelas funções do item 5.
drop policy if exists helper_payments_da_casa on public.helper_payments;
create policy helper_payments_da_casa on public.helper_payments
  for select to authenticated
  using (household_id = (select public.my_household_id()));

revoke all on public.helper_payments from anon;
revoke insert, update, delete on public.helper_payments from authenticated;

-- ---------------------------------------------------------------- 4
create table if not exists public.helper_days (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null default public.my_household_id()
    references public.households(id) on delete cascade,
  helper_id     uuid not null references public.helpers(id) on delete restrict,
  work_date     date not null,
  kind          text not null check (kind in ('full', 'half')),
  amount        numeric(10, 2) not null check (amount > 0),
  description   text check (char_length(description) <= 200),
  -- Preenchido pelo pagamento (item 5). O navegador não mexe nele.
  payment_id    uuid references public.helper_payments(id) on delete set null,
  created_by    uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists helper_days_casa_dia_idx on public.helper_days (household_id, work_date);
create index if not exists helper_days_ajudante_idx on public.helper_days (helper_id, work_date);
create index if not exists helper_days_pagamento_idx on public.helper_days (payment_id);

create or replace function public.helper_days_confere()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Dia pago não muda nem some. Só o pagamento mexe no payment_id (o
  -- navegador não tem permissão nessa coluna), inclusive ao desfazer.
  if tg_op in ('UPDATE', 'DELETE') and old.payment_id is not null then
    if tg_op = 'DELETE' or (new.helper_id, new.work_date, new.kind, new.amount, new.description)
        is distinct from (old.helper_id, old.work_date, old.kind, old.amount, old.description) then
      raise exception 'Esse dia já foi pago. Desfaça o pagamento pra mudar.' using errcode = '42501';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    new.updated_at := now();
    new.household_id := old.household_id;
    new.created_by := old.created_by;
  end if;

  if not exists (
    select 1 from public.helpers h where h.id = new.helper_id and h.household_id = new.household_id
  ) then
    raise exception 'Esse ajudante não é da empresa.' using errcode = '42501';
  end if;

  -- Dia novo (ou mudado) dentro de um ciclo já pago desse ajudante: o
  -- recibo assinado não teria ele.
  if new.payment_id is null and (
    tg_op = 'INSERT' or (new.helper_id, new.work_date) is distinct from (old.helper_id, old.work_date)
  ) and exists (
    select 1 from public.helper_payments p
    where p.helper_id = new.helper_id and new.work_date between p.cycle_start and p.cycle_end
  ) then
    raise exception 'Esse ciclo do ajudante já foi pago. Desfaça o pagamento pra lançar mais um dia.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists helper_days_confere on public.helper_days;
create trigger helper_days_confere
  before insert or update or delete on public.helper_days
  for each row execute function public.helper_days_confere();

alter table public.helper_days enable row level security;

-- Os dias são da empresa: os dois sócios lançam, corrigem e apagam.
drop policy if exists helper_days_da_casa on public.helper_days;
create policy helper_days_da_casa on public.helper_days
  for all to authenticated
  using (household_id = (select public.my_household_id()))
  with check (
    household_id = (select public.my_household_id())
    and (select public.minha_casa_e_empresa())
  );

revoke all on public.helper_days from anon;
revoke insert, update on public.helper_days from authenticated;
grant insert (helper_id, work_date, kind, amount, description) on public.helper_days to authenticated;
grant update (helper_id, work_date, kind, amount, description) on public.helper_days to authenticated;

-- ---------------------------------------------------------------- 5
create or replace function public.pagar_ciclo(
  p_ajudante uuid,
  p_inicio   date,
  p_fim      date,
  p_pago_em  date,
  p_forma    public.payment_method,
  p_conta    uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_casa      uuid := public.my_household_id();
  v_eu        uuid := auth.uid();
  v_nome      text;
  v_total     numeric(12, 2);
  v_diarias   int;
  v_meias     int;
  v_categoria uuid;
  v_gasto     uuid;
  v_pagamento uuid;
begin
  if v_casa is null or not public.minha_casa_e_empresa() then
    raise exception 'Ajudantes são só da empresa.';
  end if;
  select name into v_nome from public.helpers where id = p_ajudante and household_id = v_casa;
  if v_nome is null then
    raise exception 'Esse ajudante não é da empresa.';
  end if;
  if p_inicio is null or p_fim is null or p_fim < p_inicio or p_pago_em is null then
    raise exception 'Período inválido.';
  end if;
  if p_forma = 'card' then
    raise exception 'Pagamento de ajudante é por Pix, dinheiro, boleto ou cheque.';
  end if;
  if p_conta is not null and not exists (
    select 1 from public.bank_accounts b
    join public.profiles p on p.id = b.user_id
    where b.id = p_conta and p.household_id = v_casa
  ) then
    raise exception 'Essa conta não é da empresa.';
  end if;
  if exists (select 1 from public.helper_payments where helper_id = p_ajudante and cycle_start = p_inicio) then
    raise exception 'Esse ciclo do ajudante já foi pago.';
  end if;

  select coalesce(sum(amount), 0),
         count(*) filter (where kind = 'full'),
         count(*) filter (where kind = 'half')
    into v_total, v_diarias, v_meias
    from public.helper_days
    where helper_id = p_ajudante and work_date between p_inicio and p_fim and payment_id is null;
  if v_total <= 0 then
    raise exception 'Nenhum dia pra pagar nesse ciclo.';
  end if;

  -- A categoria "Ajudantes" de quem pagou (categoria é de cada um).
  insert into public.categories (user_id, name, color)
  values (v_eu, 'Ajudantes', '#C9A227')
  on conflict (user_id, name) do update set archived = false;
  select id into v_categoria from public.categories where user_id = v_eu and name = 'Ajudantes';

  insert into public.expenses (user_id, payment_method, kind, category_id, description, amount, start_date, notes, bank_account_id)
  values (
    v_eu, p_forma, 'variable', v_categoria,
    'Diárias — ' || v_nome,
    v_total, p_pago_em,
    format('Ciclo %s a %s: %s diária(s) e %s meia(s) diária(s).',
      to_char(p_inicio, 'DD/MM/YYYY'), to_char(p_fim, 'DD/MM/YYYY'), v_diarias, v_meias),
    case when p_forma in ('pix', 'boleto', 'check') then p_conta end
  )
  returning id into v_gasto;

  insert into public.helper_payments (household_id, helper_id, cycle_start, cycle_end, amount, paid_on, expense_id, paid_by)
  values (v_casa, p_ajudante, p_inicio, p_fim, v_total, p_pago_em, v_gasto, v_eu)
  returning id into v_pagamento;

  update public.helper_days
    set payment_id = v_pagamento
    where helper_id = p_ajudante and work_date between p_inicio and p_fim and payment_id is null;

  return v_pagamento;
end;
$$;

revoke all on function public.pagar_ciclo(uuid, date, date, date, public.payment_method, uuid) from public, anon;
grant execute on function public.pagar_ciclo(uuid, date, date, date, public.payment_method, uuid) to authenticated;

-- Desfazer = apagar o gasto gerado: a cascata apaga o pagamento e solta os dias.
create or replace function public.desfazer_pagamento(p_pagamento uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_gasto uuid;
begin
  select expense_id into v_gasto
    from public.helper_payments
    where id = p_pagamento and household_id = public.my_household_id();
  if v_gasto is null then
    raise exception 'Pagamento não encontrado.';
  end if;
  delete from public.expenses where id = v_gasto;
end;
$$;

revoke all on function public.desfazer_pagamento(uuid) from public, anon;
grant execute on function public.desfazer_pagamento(uuid) to authenticated;
