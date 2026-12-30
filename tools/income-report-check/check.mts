// Проверка сообщения «Поступления» без БД и Telegram: node --experimental-strip-types tools/income-report-check/check.mts
import { buildIncomeMessage, fmtK, incomeWindow } from '../../supabase/functions/_shared/income-report.ts';

let fails = 0;
const ok = (c: boolean, msg: string) => { if (!c) { fails++; console.log('  ❌', msg); } else console.log('  ✅', msg); };

const w = incomeWindow('2026-12-30');
ok(w.from === '2026-12-29T11:00:00.000Z' && w.to === '2026-12-30T11:00:00.000Z', 'окно: 29.12 18:00 – 30.12 18:00 Дананг = 11:00–11:00 UTC');
ok(fmtK(850000) === '850к' && fmtK(1250000) === '1 250к' && fmtK(190000) === '190к' && fmtK(1250500) === '1 250 500 ₫' && fmtK(500) === '500 ₫', 'суммы: «к» при ровных тысячах, иначе полной суммой с ₫');

const t = buildIncomeMessage('2026-12-30', [
  { at: '2026-12-30T09:40:00Z', amount: 850000, tag: 'QR' },
  { at: '2026-12-29T12:33:00Z', amount: 190000, tag: 'Нал' },
  { at: '2026-12-29T17:05:00Z', amount: 50000, tag: 'Прочее' },
]);
ok(t === '💵 Поступления 30.12.2026 (29.12 18:00 – 30.12 18:00)\n29.12 19:33 — 190к · Нал\n30.12 00:05 — 50к · Прочее\n16:40 — 850к · QR\n💰 Итого: 1 090к'.replace('30.12 00:05', '00:05'), 'формат, порядок по времени, дата только у вчерашних строк, итог последней строкой');
ok(buildIncomeMessage('2026-12-30', [{ at: '2026-12-30T01:00:00Z', amount: 1250500, tag: 'QR' }]).endsWith('\n💰 Итого: 1 250 500 ₫'), 'итог не ровными тысячами — полной суммой с ₫');
ok(buildIncomeMessage('2027-01-01', []) === '💵 Поступления 01.01.2027 (31.12 18:00 – 01.01 18:00)\nПоступлений нет', 'нет поступлений + переход через год');
ok(!/Итого/.test(buildIncomeMessage('2027-01-01', [])) && !/<b>/.test(t), 'нет поступлений — без итога; без HTML');

console.log(fails ? `\n❌ ошибок: ${fails}` : '\n✅ поступления: все проверки пройдены');
if (fails) process.exit(1);
