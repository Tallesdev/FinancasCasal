-- =====================================================================
-- Migração 028 — Registro dos avisos (C49)
--
-- O aviso do pagamento dos ajudantes sai do servidor (rotina diária da
-- Vercel, /api/cron/avisos), por e-mail hoje e por WhatsApp no futuro.
-- Esta tabela guarda cada envio, pra:
--   - não mandar o mesmo aviso duas vezes pra mesma pessoa no mesmo canal
--     (a rotina pode rodar de novo, ou ser chamada na mão);
--   - dar pra ver depois o que foi, o que falhou e por quê.
--
-- Quem escreve é só o servidor (chave secreta). Os sócios só leem.
-- Seguro num banco com dados: só cria coisa nova.
-- =====================================================================

create table if not exists public.notifications_log (
  id            uuid primary key default gen_random_uuid(),
  household_id  uuid not null references public.households(id) on delete cascade,
  -- O que avisou: 'ajudantes_pagamento'.
  kind          text not null check (char_length(kind) <= 60),
  -- Do que é o aviso: no dos ajudantes, o início do ciclo (YYYY-MM-DD).
  ref           text not null check (char_length(ref) <= 60),
  channel       text not null check (channel in ('email', 'whatsapp', 'push')),
  recipient     text not null check (char_length(recipient) <= 200),
  status        text not null check (status in ('enviado', 'falhou')),
  detail        text check (char_length(detail) <= 500),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (household_id, kind, ref, channel, recipient)
);

create index if not exists notifications_log_casa_idx on public.notifications_log (household_id, created_at desc);

alter table public.notifications_log enable row level security;

drop policy if exists notifications_log_da_casa on public.notifications_log;
create policy notifications_log_da_casa on public.notifications_log
  for select to authenticated
  using (household_id = (select public.my_household_id()));

revoke all on public.notifications_log from anon;
revoke insert, update, delete on public.notifications_log from authenticated;
