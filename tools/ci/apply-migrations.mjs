// Применяет НОВЫЕ миграции из supabase/migrations к проду и записывает их в supabase_migrations.schema_migrations.
//   node tools/ci/apply-migrations.mjs [--dry]
// «Новая» = версии нет в schema_migrations И она больше максимальной записанной (старые файлы без записи — применены вручную раньше — пропускаются с предупреждением).
// Порядок — по версии; на первой ошибке остановка (следующие не применяются, код 1). Файл целиком — одним запросом (одна транзакция).
import { readdirSync, readFileSync } from 'node:fs';
import { sql } from './lib.mjs';

const dry = process.argv.includes('--dry');
const rows = await sql('select version from supabase_migrations.schema_migrations', { readOnly: true });
const done = new Set(rows.map((r) => r.version));
const max = [...done].sort().at(-1) ?? '';
const files = readdirSync('supabase/migrations').filter((f) => /^\d{14}_.+\.sql$/.test(f)).sort();
const pending = files.filter((f) => !done.has(f.slice(0, 14)) && f.slice(0, 14) > max);
const skipped = files.filter((f) => !done.has(f.slice(0, 14)) && f.slice(0, 14) <= max);
if (skipped.length) console.log(`::warning::Файлы без записи в schema_migrations (старше последней записанной ${max}, пропущены): ${skipped.join(', ')}`);
console.log(`Применено в БД: ${done.size}, файлов: ${files.length}, новых: ${pending.length}${pending.length ? `\n  ${pending.join('\n  ')}` : ''}`);
if (dry) process.exit(0);
for (const f of pending) {
  const version = f.slice(0, 14);
  const name = f.slice(15, -4).replace(/'/g, "''");
  console.log(`→ ${f}`);
  await sql(readFileSync(`supabase/migrations/${f}`, 'utf8'));
  await sql(`insert into supabase_migrations.schema_migrations(version, name) values ('${version}', '${name}') on conflict do nothing`);
  console.log('  ok');
}
