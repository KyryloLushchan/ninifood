// Деплой изменённых Edge Functions.
//   node tools/ci/deploy-functions.mjs <base-sha|-> [--dry] [--all]
// Изменилась supabase/functions/<имя>/ → деплой этой функции; изменилась _shared/ → деплой всех (общий код); --all — все.
// verify_jwt берётся из supabase/config.toml (--no-verify-jwt при false); функции без записи там — ошибка (иначе CLI включил бы JWT).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { REF, functionNames, verifyJwtMap } from './lib.mjs';

const [base, ...flags] = process.argv.slice(2);
const dry = flags.includes('--dry');
const names = functionNames();
let target = new Set();
if (flags.includes('--all') || !base || base === '-' || /^0+$/.test(base)) target = new Set(names);
else {
  let files;
  try {
    files = execFileSync('git', ['diff', '--name-only', base, 'HEAD', '--', 'supabase/functions'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch {
    console.log('::warning::git diff не удался — деплою все функции');
    files = ['supabase/functions/_shared/x'];
  }
  for (const f of files) {
    const m = /^supabase\/functions\/([^/]+)\//.exec(f);
    if (!m) continue;
    if (m[1] === '_shared') names.forEach((n) => target.add(n));
    else if (names.includes(m[1]) && existsSync(`supabase/functions/${m[1]}`)) target.add(m[1]);
  }
}
const list = [...target].sort();
console.log(`Функции к деплою (${list.length}): ${list.join(', ') || '—'}`);
const jwt = verifyJwtMap();
const missing = list.filter((n) => !jwt.has(n));
if (missing.length) {
  console.error(`Нет [functions.<имя>] verify_jwt в supabase/config.toml: ${missing.join(', ')}`);
  process.exit(1);
}
if (dry) process.exit(0);
// --yes: CLI 3.x без терминала иначе спрашивает подтверждение и ничего не деплоит.
// Сбой одной функции не останавливает остальные; в конце — итог по каждой, код 1 при любой ошибке.
const failed = [];
for (const n of list) {
  console.log(`→ ${n} (verify_jwt=${jwt.get(n)})`);
  try {
    execFileSync('supabase', ['functions', 'deploy', n, '--project-ref', REF, '--yes', ...(jwt.get(n) ? [] : ['--no-verify-jwt'])], { stdio: 'inherit' });
  } catch {
    failed.push(n);
  }
}
console.log('Итог:');
for (const n of list) console.log(`  ${failed.includes(n) ? '❌' : '✅'} ${n}`);
if (failed.length) {
  console.error(`Не задеплоены (${failed.length}): ${failed.join(', ')}`);
  process.exit(1);
}
