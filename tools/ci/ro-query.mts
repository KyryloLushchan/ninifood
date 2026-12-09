// Чтение прода только для чтения (роль claude_readonly, Session pooler): deno run -A tools/ci/ro-query.mts "select count(*) from orders"
// Строка подключения — только в переменной окружения READONLY_DB_URL (в репозитории её нет и быть не должно). Результат — JSON в stdout.
import postgres from 'npm:postgres@3.4.5';

const url = Deno.env.get('READONLY_DB_URL');
const query = Deno.args.join(' ').trim();
if (!url) { console.error('READONLY_DB_URL не задана'); Deno.exit(2); }
if (!query) { console.error('Использование: deno run -A tools/ci/ro-query.mts "<SQL>"'); Deno.exit(2); }
const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
try {
  console.log(JSON.stringify(await sql.unsafe(query), null, 2));
} catch (e) {
  console.error(String((e as Error).message));
  Deno.exit(1);
} finally {
  await sql.end();
}
