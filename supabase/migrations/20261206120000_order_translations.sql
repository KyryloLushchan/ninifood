-- Перевод комментария клиента и поля «отель» на вьетнамский для точек курьера (режим VI): хранится в заказе, считается один раз.
alter table public.orders add column if not exists comment_vi text;
alter table public.orders add column if not exists hotel_vi text;
-- исходный текст (comment + hotel), с которого сделан перевод: при правке комментария/отеля старый перевод перестаёт использоваться
alter table public.orders add column if not exists tr_src text;

-- После создания заказа и правки comment/hotel просим edge-функцию translate-order перевести (асинхронно, pg_net). Сбой перевода заказ не ломает.
create or replace function public.orders_translate_trigger() returns trigger
language plpgsql security definer set search_path = public, vault, net as $$
begin
  begin
    perform net.http_post(
      url := 'https://jeeaairmlcpueghttnky.supabase.co/functions/v1/translate-order',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
      body := jsonb_build_object('order_id', new.id),
      timeout_milliseconds := 30000
    );
  exception when others then
    null;
  end;
  return new;
end $$;
revoke all on function public.orders_translate_trigger() from public, anon, authenticated;

drop trigger if exists orders_translate on public.orders;
create trigger orders_translate after insert or update of comment, hotel on public.orders
  for each row execute function public.orders_translate_trigger();

insert into public.settings (key, value, is_public) values ('translate_model', 'gpt-5-nano', false) on conflict (key) do nothing;
