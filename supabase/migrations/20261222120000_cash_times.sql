-- Касса: время поступления денег по заказам (только для показа во вкладке «Касса»; «Деньги» не меняются).
-- orders.confirmed_at — первое подтверждение (QR / «другой способ»): ставится один раз и больше не меняется
--   (восстановленный заказ сохраняет первое время). Старые доставленные заказы — null (время потеряно).
-- order_days.delivered_at — когда админ отметил день «Доставлено» (не кнопка курьера); снятие отметки — null.

alter table public.orders add column if not exists confirmed_at timestamptz;
alter table public.order_days add column if not exists delivered_at timestamptz;

create or replace function public.orders_set_confirmed_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  -- только переход из «Новый» (или восстановление из «Отменён»): иначе у старых доставленных заказов без времени
  -- снятие отметки «Доставлено» (delivered → confirmed) записало бы текущее время как подтверждение.
  if new.confirmed_at is null and new.status in ('confirmed', 'delivered')
     and (tg_op = 'INSERT' or old.status in ('new', 'cancelled')) then
    new.confirmed_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists orders_confirmed_at on public.orders;
create trigger orders_confirmed_at
  before insert or update of status on public.orders
  for each row execute function public.orders_set_confirmed_at();

create or replace function public.order_days_set_delivered_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.delivered is true and (tg_op = 'INSERT' or old.delivered is not true) then
    new.delivered_at := now();
  elsif new.delivered is not true then
    new.delivered_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists order_days_delivered_at on public.order_days;
create trigger order_days_delivered_at
  before insert or update of delivered on public.order_days
  for each row execute function public.order_days_set_delivered_at();

revoke all on function public.orders_set_confirmed_at() from public, anon, authenticated;
revoke all on function public.order_days_set_delivered_at() from public, anon, authenticated;

-- Прошлое, где время известно:
-- подтверждённые (ещё не доставленные) — время последней смены статуса;
update public.orders set confirmed_at = status_changed_at
 where confirmed_at is null and status = 'confirmed' and status_changed_at is not null;
-- первый день наличных заказов — время автозаписи кассы (= нажатие «Доставлено»); записи, внесённые задним числом
-- при запуске кассы (до 31.10.2026), времени нажатия не содержат.
update public.order_days d set delivered_at = m.created_at
  from public.cash_movements m
 where m.order_id = d.order_id and m.date = d.delivery_date and d.delivered and d.delivered_at is null
   and m.created_at >= '2026-10-31';
