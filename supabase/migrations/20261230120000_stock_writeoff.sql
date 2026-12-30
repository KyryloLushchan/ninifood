-- Автосписание со склада в 07:30 (daily-report, итог кухне): продукты по техкартам и упаковка на обеды.
-- auto_key — защита от повтора («recipe:2026-12-30:khoai_tay», «pack:2026-12-30:hop»); у ручных записей пусто (NULL не конфликтуют).
alter table public.stock_moves add column if not exists auto_key text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'stock_moves_auto_key_key') then
    alter table public.stock_moves add constraint stock_moves_auto_key_key unique (auto_key);
  end if;
end $$;

-- Автор: из JWT; у автосписания (service role, JWT нет) — «авто».
create or replace function public.stock_moves_set_author()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.created_at := now();
  new.created_by := auth.uid();
  new.created_by_email := coalesce(auth.jwt() ->> 'email', case when new.auto_key is not null then 'авто' end);
  return new;
end;
$$;
revoke all on function public.stock_moves_set_author() from public, anon, authenticated;

-- Упаковка на 1 обед (Настройки → Курьеры): боксов и пакетов.
insert into public.settings (key, value, is_public) values ('stock_pack_boxes', '4', false), ('stock_pack_bags', '1', false)
  on conflict (key) do nothing;
