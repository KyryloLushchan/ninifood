-- Склад: скрыть продукт со склада (повару продолжает идти) и удалить неиспользуемый продукт вместе с его движениями.

alter table public.kitchen_products add column if not exists stock_hidden boolean not null default false;

-- Удалить продукт из справочника. Только админ; продукт из техкарт (kitchen_recipes.items[].p) не удаляется — ошибка in_recipes.
-- Движения склада продукта удаляются вместе с ним (RLS на stock_moves пускает удалять только записи моложе 7 дней, поэтому здесь security definer).
create or replace function public.admin_stock_delete_product(p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_moves int;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  perform 1 from kitchen_products where key = p_key for update;
  if not found then
    raise exception 'not_found';
  end if;
  if exists (select 1 from kitchen_recipes r, jsonb_array_elements(r.items) it where it->>'p' = p_key) then
    raise exception 'in_recipes';
  end if;
  delete from stock_moves where product_key = p_key;
  get diagnostics v_moves = row_count;
  delete from kitchen_products where key = p_key;
  return jsonb_build_object('deleted', true, 'moves', v_moves);
end;
$$;

revoke all on function public.admin_stock_delete_product(text) from public, anon;
grant execute on function public.admin_stock_delete_product(text) to authenticated;
