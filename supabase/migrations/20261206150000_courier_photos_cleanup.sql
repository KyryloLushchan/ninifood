-- Отмена постоянных комментариев клиентов (миграция 20261206140000 откатывается): таблица, колонки и cron удаляются.
select cron.unschedule('courier-notes-cleanup') where exists (select 1 from cron.job where jobname = 'courier-notes-cleanup');
drop table if exists public.courier_client_notes;
alter table public.courier_route_msgs drop column if exists c_nick, drop column if exists c_phone, drop column if exists c_lat, drop column if exists c_lng;

-- Автоочистка бакета courier-photos: фото точек старше 7 дней, раз в сутки ночью (00:30 Дананг = 17:30 UTC).
select cron.schedule(
  'courier-photos-cleanup',
  '30 17 * * *',
  $$select net.http_post(
      url := 'https://jeeaairmlcpueghttnky.supabase.co/functions/v1/courier-photos-cleanup',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
      body := '{}'::jsonb
    )$$
);
