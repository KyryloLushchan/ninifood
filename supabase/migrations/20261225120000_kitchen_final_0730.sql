-- Заказ на сегодня — до 07:30 (Дананг). Ops: 00:00 предварительно (без продуктов), 07:30 итог + продукты повару; 09:00 — курьерский отчёт в Orders + маршрут.
-- 07:30 Дананг = 00:30 UTC: итог кухне (+ продукты повару на итоговое количество).
select cron.schedule(
  'daily-kitchen-final',
  '30 0 * * *',
  $$select net.http_post(
      url := 'https://jeeaairmlcpueghttnky.supabase.co/functions/v1/daily-report',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
      body := '{"parts":"kitchen","stage":"final"}'::jsonb,
      timeout_milliseconds := 60000
    )$$
);

-- 09:00 Дананг = 02:00 UTC: только курьерский отчёт в Orders + публикация маршрута (кухня ушла в 07:30).
select cron.alter_job(jobid, schedule := '0 2 * * *', command := $c$select net.http_post(
      url := 'https://jeeaairmlcpueghttnky.supabase.co/functions/v1/daily-report',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
      body := '{"parts":"courier","stage":"final"}'::jsonb
    )$c$) from cron.job where jobname = 'daily-courier-report';
