-- Склад (этап 1): справочник продуктов = kitchen_products (тот же, что у техкарт повара) + категория; движения — stock_moves.
-- Остаток не хранится: приход − списание по движениям (старт 0). Автосписания по техкартам пока нет.
-- Права: запись — только админ; чтение — админ и viewer. Движения не редактируются; удалить — админ, только записи моложе 7 дней.

alter table public.kitchen_products add column if not exists category text not null default 'food';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'kitchen_products_category_check') then
    alter table public.kitchen_products add constraint kitchen_products_category_check check (category in ('food', 'spice', 'pack'));
  end if;
end $$;
update public.kitchen_products set category = 'spice' where spice and category = 'food';

create table if not exists public.stock_moves (
  id          bigint generated always as identity primary key,
  product_key text not null references public.kitchen_products (key) on update cascade,
  kind        text not null check (kind in ('in', 'out')),
  -- в единицах справочника: g / ml / pc
  qty         numeric(12, 3) not null check (qty > 0),
  -- приход: сумма за всю закупку, ₫ (необязательно); у списания пусто
  price       bigint check (price is null or price >= 0),
  -- списание: испортилось / брак / другое; у прихода пусто
  reason      text check (reason is null or reason in ('spoiled', 'defect', 'other')),
  date        date not null,
  comment     text check (comment is null or length(comment) <= 300),
  created_at  timestamptz not null default now(),
  created_by  uuid,
  created_by_email text,
  check ((kind = 'in' and reason is null) or (kind = 'out' and reason is not null and price is null))
);
create index if not exists stock_moves_product_idx on public.stock_moves (product_key, date desc, id desc);

-- Автор записи — из JWT, не из запроса клиента.
create or replace function public.stock_moves_set_author()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.created_at := now();
  new.created_by := auth.uid();
  new.created_by_email := auth.jwt() ->> 'email';
  return new;
end;
$$;
revoke all on function public.stock_moves_set_author() from public, anon, authenticated;

drop trigger if exists stock_moves_author on public.stock_moves;
create trigger stock_moves_author before insert on public.stock_moves
  for each row execute function public.stock_moves_set_author();

alter table public.stock_moves enable row level security;
revoke all on public.stock_moves from anon, authenticated;
grant select, insert, delete on public.stock_moves to authenticated;

drop policy if exists stock_moves_admin_read on public.stock_moves;
drop policy if exists stock_moves_viewer_read on public.stock_moves;
drop policy if exists stock_moves_admin_insert on public.stock_moves;
drop policy if exists stock_moves_admin_delete on public.stock_moves;
create policy stock_moves_admin_read on public.stock_moves for select to authenticated using (public.is_admin());
create policy stock_moves_viewer_read on public.stock_moves for select to authenticated using ((select public.is_viewer()));
create policy stock_moves_admin_insert on public.stock_moves for insert to authenticated with check (public.is_admin());
create policy stock_moves_admin_delete on public.stock_moves for delete to authenticated
  using (public.is_admin() and created_at > now() - interval '7 days');
