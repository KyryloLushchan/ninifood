-- Поступления денег в Orders каждый день в 18:00 Дананг (11:00 UTC), включая воскресенья и закрытые дни (edge-функция income-report).
do $$ begin
  if exists (select 1 from cron.job where jobname = 'daily-income-report') then
    perform cron.unschedule('daily-income-report');
  end if;
end $$;
select cron.schedule(
  'daily-income-report',
  '0 11 * * *',
  $$select net.http_post(
      url := 'https://jeeaairmlcpueghttnky.supabase.co/functions/v1/income-report',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    )$$
);
