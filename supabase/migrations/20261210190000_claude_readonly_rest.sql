-- Чтение через PostgREST (HTTPS) для роли claude_readonly: PostgREST подключается как authenticator и переключается на роль из claim `role` в JWT,
-- для этого authenticator должен быть её членом. Права роли — те же, что в 20261210170000 (SELECT на 24 таблицы, политики SELECT, без записи и без закрытых таблиц).
-- Отозвать доступ по HTTPS: revoke claude_readonly from authenticator.
grant claude_readonly to authenticator;
