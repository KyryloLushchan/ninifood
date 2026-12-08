-- «Голодны?» (renewal-followup) выключено: в Renewals остаются только напоминания в 20:00 (первый разовый и продление, функция renewal-reminder).
-- Задание остаётся в cron.job неактивным; включить: select cron.alter_job(jobid, active := true) from cron.job where jobname = 'daily-renewal-followup'.
-- Миграция идемпотентна и после 20261106140000 (которая создаёт задание активным) оставляет его выключенным.
select cron.alter_job(jobid, active := false) from cron.job where jobname = 'daily-renewal-followup';
