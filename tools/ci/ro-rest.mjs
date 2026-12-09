#!/usr/bin/env node
// Чтение прода по HTTPS (PostgREST) от имени роли claude_readonly — только GET, без зависимостей.
//   node tools/ci/ro-rest.mjs <таблица> [строка-запроса]
//   node tools/ci/ro-rest.mjs orders "select=order_number,status&status=eq.confirmed&limit=5"
//   node tools/ci/ro-rest.mjs order_days "select=delivery_date,qty,orders(order_number)&delivery_date=eq.2026-12-10"
// Заголовки: apikey — публичный anon-ключ (из src/config/supabase.ts или SUPABASE_ANON_KEY; шлюзу Supabase нужен именно он),
// Authorization: Bearer <JWT роли> — из переменной READONLY_JWT. Если JWT подставляет сетевой прокси окружения (Network secrets),
// READONLY_JWT можно не задавать: тогда Authorization скрипт не шлёт. Без JWT запрос идёт как anon и получит 401.
// Токен в вывод не попадает. Права роли — SELECT на рабочие таблицы public (список — в CLAUDE.md); закрытые таблицы и запись/RPC дают 401/403.
import { readFileSync } from 'node:fs';

const BASE = (process.env.SUPABASE_URL || 'https://jeeaairmlcpueghttnky.supabase.co').replace(/\/$/, '');
const [table, query = ''] = process.argv.slice(2);
if (!table || !/^[a-z_][a-z0-9_]*$/.test(table)) {
  console.error('Использование: node tools/ci/ro-rest.mjs <таблица> [строка-запроса PostgREST]');
  process.exit(2);
}
let anon = process.env.SUPABASE_ANON_KEY || '';
if (!anon) {
  try {
    anon = /eyJ[\w-]+\.[\w-]+\.[\w-]+/.exec(readFileSync(new URL('../../src/config/supabase.ts', import.meta.url), 'utf8'))?.[0] ?? '';
  } catch {}
}
if (!anon) {
  console.error('Нет anon-ключа: задайте SUPABASE_ANON_KEY или запускайте из репозитория (src/config/supabase.ts)');
  process.exit(2);
}
const jwt = (process.env.READONLY_JWT || '').trim();
const headers = { apikey: anon, Accept: 'application/json', ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) };
const res = await fetch(`${BASE}/rest/v1/${table}${query ? `?${query.replace(/^\?/, '')}` : ''}`, { method: 'GET', headers });
const text = await res.text();
if (!res.ok) {
  console.error(`HTTP ${res.status}: ${text.slice(0, 400)}`);
  process.exit(1);
}
console.log(text);
