-- ЗП курьера: больше не списывается в кассу кнопкой. Недельный отчёт (вс 09:00) — только уведомление в Orders;
-- при его отправке дни недели закрываются от правок (поля paid_* в courier_pay_days = зафиксированный расчёт, это не выплата).
-- Расход владелец вносит в кассу вручную. Прошлые выплаты (courier_payouts status 'paid') и их расходы не трогаются;
-- старая функция courier_payout_pay остаётся в базе, но больше не вызывается.

alter table public.courier_payouts drop constraint if exists courier_payouts_status_check;
alter table public.courier_payouts add constraint courier_payouts_status_check check (status in ('pending', 'paid', 'closed'));

create or replace function public.courier_week_close(p_payout bigint, p_days jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  po record;
  d jsonb;
  n int := 0;
begin
  select * into po from public.courier_payouts where id = p_payout for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if jsonb_typeof(p_days) <> 'array' then return jsonb_build_object('status', 'bad_request'); end if;
  for d in select * from jsonb_array_elements(p_days) loop
    insert into public.courier_pay_days (date, courier, paid_at, paid_by, paid_addresses, paid_km, paid_amount, payout_id)
    values ((d ->> 'date')::date, (d ->> 'courier')::smallint, now(), 'недельный отчёт', (d ->> 'addresses')::int, (d ->> 'km')::numeric, (d ->> 'amount')::bigint, p_payout)
    on conflict (date, courier) do update set paid_at = now(), paid_by = excluded.paid_by, paid_addresses = excluded.paid_addresses, paid_km = excluded.paid_km, paid_amount = excluded.paid_amount, payout_id = p_payout
      where public.courier_pay_days.paid_at is null; -- уже закрытый/выплаченный день не меняется
    n := n + 1;
  end loop;
  return jsonb_build_object('status', 'closed', 'days', n);
end;
$$;
revoke all on function public.courier_week_close(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.courier_week_close(bigint, jsonb) to service_role;
