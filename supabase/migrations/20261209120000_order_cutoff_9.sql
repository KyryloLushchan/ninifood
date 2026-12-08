-- Заказ на сегодня принимается до 09:00 (Дананг). Ops: 00:00 предварительно + 09:00 итог; курьер/Orders/маршрут — в 09:00.
-- Снимок предварительного отчёта кухне (для пометки «Без изменений с 00:00» в итоге). Только service role.
create table if not exists public.kitchen_prelim (
  date date primary key,
  text text not null,
  created_at timestamptz not null default now()
);
alter table public.kitchen_prelim enable row level security; -- политик нет: ролям API не виден
revoke all on public.kitchen_prelim from anon, authenticated;

-- 09:00 Дананг = 02:00 UTC: курьерский отчёт в Orders + итог кухне + маршрут (раньше было в 00:00 = 17:00 UTC).
select cron.alter_job(jobid, schedule := '0 2 * * *', command := $c$select net.http_post(
      url := 'https://jeeaairmlcpueghttnky.supabase.co/functions/v1/daily-report',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
      body := '{"stage":"final"}'::jsonb
    )$c$) from cron.job where jobname = 'daily-courier-report';

-- 00:00 Дананг = 17:00 UTC: только кухня, предварительно.
select cron.schedule(
  'daily-kitchen-prelim',
  '0 17 * * *',
  $$select net.http_post(
      url := 'https://jeeaairmlcpueghttnky.supabase.co/functions/v1/daily-report',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
      body := '{"parts":"kitchen","stage":"prelim"}'::jsonb
    )$$
);
