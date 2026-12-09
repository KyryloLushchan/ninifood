-- Роль только для чтения (облачная сессия Claude Code): SELECT на рабочие таблицы public, без записи, без auth/storage/vault/cron
-- и без таблиц с секретами/логами доступа (admins, viewers, order_drafts, order_attempts, auth_attempts, renewal_attempts, renewal_links, security_alerts, order_client_errors).
-- Пароль здесь НЕ задаётся (ALTER ROLE … PASSWORD выполняется вручную владельцем, вне репозитория); без пароля войти нельзя.
-- Подключение: Session pooler, пользователь claude_readonly.<project-ref>.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'claude_readonly') then
    create role claude_readonly login nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls connection limit 3;
  end if;
end $$;
alter role claude_readonly set default_transaction_read_only = on;
alter role claude_readonly set statement_timeout = '15s';
alter role claude_readonly set idle_in_transaction_session_timeout = '30s';
alter role claude_readonly set search_path = public;

grant usage on schema public to claude_readonly;
do $$
declare t text;
begin
  foreach t in array array[
    'ad_visits', 'cash_categories', 'cash_movements', 'client_courier_notes', 'client_kitchen_notes', 'courier_button_log',
    'courier_pay_days', 'courier_pay_log', 'courier_payouts', 'courier_route_msgs', 'customer_discounts', 'customers',
    'kitchen_notes', 'kitchen_prelim', 'menu_dishes', 'order_days', 'order_edits', 'order_surcharges', 'orders',
    'renewal_first_notices', 'renewal_sent', 'route_overrides', 'settings', 'vip_customers'
  ] loop
    execute format('revoke all on public.%I from claude_readonly', t);
    execute format('grant select on public.%I to claude_readonly', t);
    -- RLS включён на таблицах: роли нужна своя политика чтения (остальные политики — для authenticated/anon)
    execute format('drop policy if exists claude_readonly_select on public.%I', t);
    execute format('create policy claude_readonly_select on public.%I for select to claude_readonly using (true)', t);
  end loop;
end $$;
