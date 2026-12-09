// Общее для CI-скриптов: проект, вызов Management API (SQL), настройки функций из supabase/config.toml.
import { readFileSync, readdirSync, statSync } from 'node:fs';

export const REF = process.env.SUPABASE_PROJECT_REF || 'jeeaairmlcpueghttnky';
const TOKEN = process.env.SUPABASE_ACCESS_TOKEN || '';

/** SQL через Management API (тот же путь, которым миграции применялись вручную). Токен в вывод не попадает. */
export async function sql(query, { readOnly = false } = {}) {
  if (!TOKEN) throw new Error('SUPABASE_ACCESS_TOKEN не задан');
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query${readOnly ? '/read-only' : ''}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`SQL: HTTP ${r.status}: ${text.slice(0, 500)}`);
  return JSON.parse(text);
}

/** Функции из supabase/functions (без _shared). */
export const functionNames = () =>
  readdirSync('supabase/functions').filter((d) => d !== '_shared' && statSync(`supabase/functions/${d}`).isDirectory()).sort();

/** verify_jwt по функциям из config.toml; нет записи → undefined (деплой тогда прервётся: состояние должно быть явным). */
export function verifyJwtMap() {
  const cfg = readFileSync('supabase/config.toml', 'utf8');
  const m = new Map();
  for (const x of cfg.matchAll(/\[functions\.([\w-]+)\]\s*\nverify_jwt = (true|false)/g)) m.set(x[1], x[2] === 'true');
  return m;
}
