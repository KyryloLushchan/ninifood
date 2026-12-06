-- Постоянные комментарии и фото к точкам курьера: сохраняются за клиентом (ник и/или телефон) и точкой на карте и сами появляются в его точке каждый день.
create table if not exists public.courier_client_notes (
  id bigserial primary key,
  nick text,                       -- ник Telegram: нижний регистр, без @
  phone text,                      -- телефон: только цифры
  lat double precision not null,   -- точка, к которой привязан комментарий (показываем, если точка заказа в пределах 50 м)
  lng double precision not null,
  note text,                       -- оригинал
  note_vi text,                    -- перевод на вьетнамский (режим VI)
  photo_url text,                  -- публичная ссылка на фото в бакете courier-photos
  is_test boolean not null default false, -- тест в личке админа: реальные точки такие записи не видят
  updated_at timestamptz not null default now(),
  updated_by text
);
create index if not exists courier_client_notes_nick_idx on public.courier_client_notes (nick);
create index if not exists courier_client_notes_phone_idx on public.courier_client_notes (phone);
alter table public.courier_client_notes enable row level security;
revoke all on public.courier_client_notes from anon, authenticated;
grant select on public.courier_client_notes to authenticated;
create policy courier_client_notes_read on public.courier_client_notes for select to authenticated using ((select public.is_admin()) or (select public.is_viewer()));

-- Личность клиента и точка в сообщении маршрута (для сохранения/удаления комментария за клиентом).
alter table public.courier_route_msgs add column if not exists c_nick text;
alter table public.courier_route_msgs add column if not exists c_phone text;
alter table public.courier_route_msgs add column if not exists c_lat double precision;
alter table public.courier_route_msgs add column if not exists c_lng double precision;

-- Автоочистка раз в сутки ночью (00:30 Дананг = 17:30 UTC): комментарии и фото клиентов, у которых не было доставок 60 дней.
select cron.schedule(
  'courier-notes-cleanup',
  '30 17 * * *',
  $$select net.http_post(
      url := 'https://jeeaairmlcpueghttnky.supabase.co/functions/v1/courier-notes-cleanup',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
      body := '{}'::jsonb
    )$$
);
