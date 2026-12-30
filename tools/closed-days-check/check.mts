// Закрытые дни и воскресенья: ни одна ежедневная рассылка кухне/курьеру не уходит. node --experimental-strip-types tools/closed-days-check/check.mts
import { dayOffReason, parseClosedDays } from '../../supabase/functions/_shared/closed-days.ts';
import { aheadToday, prepTarget } from '../../supabase/functions/_shared/kitchen-prep.ts';

let fails = 0;
const ok = (c: boolean, msg: string) => { if (!c) { fails++; console.log('  ❌', msg); } else console.log('  ✅', msg); };

const closed = new Set(parseClosedDays('2026-12-31,2027-01-01,2027-01-02,2027-01-03'));
// daily-report (00:00 предварительно, 07:30 итог + продукты + списание, 09:00 отчёт курьеру + маршрут) — по дате доставки
for (const d of ['2026-12-31', '2027-01-01', '2027-01-02']) ok(dayOffReason(d, closed) === 'closed_day', `daily-report ${d}: не отправляется (закрытый день)`);
ok(dayOffReason('2027-01-03', closed) === 'sunday' && dayOffReason('2026-12-27', new Set()) === 'sunday', 'daily-report воскресенье: не отправляется');
ok(dayOffReason('2026-12-30', closed) === null && dayOffReason('2027-01-04', closed) === null, 'daily-report 30.12 и 04.01: работает');
// kitchen-prep (12:00) — по сегодняшнему дню и дню, ДЛЯ которого заготовки
ok(prepTarget('2026-12-30', closed, null) === null, 'заготовки 30.12 (на 31.12 закрыт): не отправляются');
for (const d of ['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']) ok(prepTarget(d, closed, null) === null && aheadToday(d, [{ kind: 'ahead', weekday: 3, sort: 1, text_vi: 'x', text_ru: 'x', recipe_position: 3, lead_days: 2 } as any], closed, null).length === 0, `заготовки ${d}: не отправляются`);
ok(prepTarget('2027-01-04', closed, null) === '2027-01-05', 'заготовки 04.01 → на 05.01: работают');

console.log(fails ? `\n❌ ошибок: ${fails}` : '\n✅ закрытые дни: все проверки пройдены');
if (fails) process.exit(1);
