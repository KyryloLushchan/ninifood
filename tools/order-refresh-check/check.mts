// Проверка строки статуса и кнопок order-refresh (без БД и Telegram): node --experimental-strip-types tools/order-refresh-check/check.mts
import { statusView } from '../../supabase/functions/order-refresh/view.ts';

let fail = 0;
const eq = (name: string, a: unknown, b: unknown) => {
  const ok = JSON.stringify(a) === JSON.stringify(b);
  if (!ok) fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok ? '' : `\n  got:  ${JSON.stringify(a)}\n  want: ${JSON.stringify(b)}`}`);
};
const base = { order_number: 'NF-1186', lang: 'ru', status_changed_by: 'Kiruxxxa7', status_changed_at: '2026-12-11T07:00:00Z' };
const cb = (v: any) => v.keyboard.inline_keyboard.flat().map((b: any) => b.callback_data);

const n = statusView({ ...base, status: 'new', status_changed_at: null, status_changed_by: null }, false);
eq('new: нет строки', n.line, undefined);
eq('new: Подтвердить/Отклонить', cb(n), ['c:NF-1186', 'x:NF-1186']);
const c = statusView({ ...base, status: 'confirmed' }, false);
eq('confirmed: строка', c.line, '✅ Подтверждён — @Kiruxxxa7, 11.12 14:00');
eq('confirmed: Отменить', cb(c), ['x:NF-1186']);
const r = statusView({ ...base, status: 'confirmed', status_changed_by: 'x@gmail.com' }, true);
eq('restored админкой: «Админ»', r.line?.startsWith('♻️') && r.line.includes('— Админ,'), true);
const e = statusView({ ...base, status: 'confirmed', status_changed_by: 'x@gmail.com' }, false);
eq('email → «Админ»', e.line, '✅ Подтверждён — Админ, 11.12 14:00');
eq('admin / пусто → «Админ»', [statusView({ ...base, status: 'confirmed', status_changed_by: 'admin' }, false).line, statusView({ ...base, status: 'confirmed', status_changed_by: null }, false).line].every((l) => l?.includes('— Админ,')), true);
const d = statusView({ ...base, status: 'delivered' }, false);
eq('delivered: без кнопок', cb(d), []);
const x = statusView({ ...base, status: 'cancelled', lang: 'ua' }, false);
eq('cancelled: без кнопок', cb(x), []);
eq('cancelled ua: строка начинается с ❌', x.line?.startsWith('❌'), true);
console.log(fail ? `\n${fail} FAIL` : '\nвсё OK');
if (fail) process.exit(1);
