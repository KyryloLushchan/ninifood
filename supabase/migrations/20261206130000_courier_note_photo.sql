-- Комментарий к точке курьера: перевод на вьетнамский (оригинал остаётся в note/courier_note) и фото точки на день.
alter table public.courier_route_msgs add column if not exists note_vi text;
alter table public.courier_route_msgs add column if not exists photo_url text;
alter table public.order_days add column if not exists courier_note_vi text;
alter table public.order_days add column if not exists courier_photo_url text;

-- Публичный бакет с фото точек: имя файла — случайный uuid (угадать нельзя), листинг закрыт (политик на storage.objects нет), запись — только service role (edge-функция).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('courier-photos', 'courier-photos', true, 10485760, array['image/jpeg', 'image/png'])
on conflict (id) do nothing;
