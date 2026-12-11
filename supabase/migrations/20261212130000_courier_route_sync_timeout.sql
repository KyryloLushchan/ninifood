-- Сверка маршрута (courier-route-sync): pg_net по умолчанию ждёт ответ 5 с, сверка идёт дольше —
-- в net._http_response был только «Timeout of 5000 ms reached», результат сверки не виден.
-- Ждём до 60 с (расписание и запрос прежние; cron.schedule с тем же именем обновляет задание).
select cron.schedule(
  'courier-route-sync',
  '*/3 * * * *',
  $$select net.http_post(
      url := 'https://jeeaairmlcpueghttnky.supabase.co/functions/v1/courier-route',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
      body := '{"action":"sync"}'::jsonb,
      timeout_milliseconds := 60000
    )$$
);
