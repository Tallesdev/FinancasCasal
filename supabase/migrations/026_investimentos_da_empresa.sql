-- =====================================================================
-- Migração 026 — Investimentos da empresa (C47)
--
-- A reserva do lucro (households.reserve_pct, hoje 10%) é o dinheiro que a
-- empresa separa pra investir. Esta migração dá onde investir:
--
-- 1. investment_assets: os destinos do dinheiro da empresa (CDB, Tesouro…),
--    cada um com o peso-meta na carteira. Renomear ou mudar o peso não
--    mexe nos aportes já feitos: eles apontam pro id, não pro nome. Ativo
--    com aporte é arquivado, não apagado, pra não perder o histórico.
-- 2. investments.asset_id: o aporte aponta pro ativo. Opcional: os
--    aportes antigos (e os do lado pessoal) seguem valendo sem ele.
-- 3. investment_assets_padrao(): cria a lista inicial na primeira visita
--    da empresa à tela. Só cria se a empresa ainda não tem nenhum ativo.
--
-- Seguro num banco com dados: só cria coisa nova. A regra dos 10% não
-- muda (continua em households.reserve_pct).
-- =====================================================================

-- ---------------------------------------------------------------- 1
create table if not exists public.investment_assets (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null default public.my_household_id()
    references public.households(id) on delete cascade,
  name          text not null check (char_length(btrim(name)) between 1 and 80),
  category      text not null default 'Renda fixa' check (char_length(btrim(category)) between 1 and 40),
  -- Quanto da carteira deve ir pra este ativo (0 a 100). A soma de todos
  -- não é travada no banco: a tela avisa quando não dá 100%.
  target_pct    numeric(5, 2) not null default 0 check (target_pct >= 0 and target_pct <= 100),
  archived      boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create unique index if not exists investment_assets_nome_idx
  on public.investment_assets (household_id, lower(btrim(name)));

create or replace function public.investment_assets_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    new.updated_at := now();
    -- O ativo não muda de empresa.
    new.household_id := old.household_id;
  end if;
  new.name := btrim(new.name);
  new.category := btrim(new.category);
  return new;
end;
$$;

drop trigger if exists investment_assets_touch on public.investment_assets;
create trigger investment_assets_touch
  before insert or update on public.investment_assets
  for each row execute function public.investment_assets_touch();

alter table public.investment_assets enable row level security;

-- Os ativos são da empresa: os dois sócios veem e mexem.
drop policy if exists investment_assets_da_casa on public.investment_assets;
create policy investment_assets_da_casa on public.investment_assets
  for all to authenticated
  using (household_id = (select public.my_household_id()))
  with check (
    household_id = (select public.my_household_id())
    and (select public.minha_casa_e_empresa())
  );

revoke all on public.investment_assets from anon;

-- ---------------------------------------------------------------- 2
alter table public.investments
  add column if not exists asset_id uuid
    references public.investment_assets(id) on delete set null;

create index if not exists investments_asset_idx on public.investments (asset_id);

-- O ativo do aporte precisa ser da empresa de quem lançou.
create or replace function public.investments_ativo_da_casa()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.asset_id is not null and not exists (
    select 1
    from public.investment_assets a
    join public.profiles p on p.household_id = a.household_id
    where a.id = new.asset_id and p.id = new.user_id
  ) then
    raise exception 'Esse ativo não é da sua empresa.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists investments_ativo_da_casa on public.investments;
create trigger investments_ativo_da_casa
  before insert or update of asset_id on public.investments
  for each row execute function public.investments_ativo_da_casa();

-- ---------------------------------------------------------------- 3
create or replace function public.investment_assets_padrao()
returns setof public.investment_assets
language plpgsql
security definer
set search_path = public
as $$
declare
  v_casa uuid := public.my_household_id();
begin
  if v_casa is null or not public.minha_casa_e_empresa() then
    return;
  end if;

  if not exists (select 1 from public.investment_assets where household_id = v_casa) then
    -- Dois sócios abrindo a tela ao mesmo tempo: o índice único segura.
    insert into public.investment_assets (household_id, name, category, target_pct)
    values
      (v_casa, 'CDB',           'Renda fixa',            30),
      (v_casa, 'Tesouro Selic', 'Tesouro Direto',        30),
      (v_casa, 'LCI/LCA',       'Renda fixa',            20),
      (v_casa, 'Fundo DI',      'Renda fixa',            10),
      (v_casa, 'Poupança',      'Reserva de emergência', 10)
    on conflict do nothing;
  end if;

  return query
    select * from public.investment_assets
    where household_id = v_casa
    order by archived, created_at, name;
end;
$$;

revoke all on function public.investment_assets_padrao() from public, anon;
grant execute on function public.investment_assets_padrao() to authenticated;
